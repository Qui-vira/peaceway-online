"""Web orders API - cart checkout and order history."""
from __future__ import annotations

import base64
import binascii
import secrets
from decimal import Decimal
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentCustomer, DbSession, OptionalCustomer
from app.core.config import get_settings
from app.core.logging import get_logger
from app.models import Customer, CustomerPreferences, OrderStatus, Payment
from app.models.catalog import Product
from app.models.ops import DeliveryZone
from app.models.orders import Order, PaymentMethod
from app.services.customers import is_valid_email
from app.services.orders import create_order as create_order_record
from app.services.pricing import FeeConfig, QuoteItem, quote_order
from app.services.web_customers import get_delivery_area, is_valid_phone

log = get_logger("web_orders")

router = APIRouter(tags=["orders"])


# ── Pydantic schemas ──────────────────────────────────────────────────────────

class CartItemIn(BaseModel):
    product_id: str
    quantity: int


class CheckoutBody(BaseModel):
    items: list[CartItemIn]
    delivery_address: str | None = None
    delivery_area: str | None = None
    delivery_note: str | None = None
    payment_method: str = "BANK_TRANSFER"  # BANK_TRANSFER | FLUTTERWAVE
    # DELIVERY or PICKUP (collect at the shop, no delivery fee).
    fulfilment: str = "DELIVERY"
    # Guest checkout: required when not signed in, ignored for a signed-in customer.
    full_name: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=50)
    email: str | None = Field(default=None, max_length=255)
    # "Where did you hear about us?" and the UTM tags captured on landing.
    heard_about: str | None = Field(default=None, max_length=120)
    attribution: dict | None = None


class OrderItemOut(BaseModel):
    product_id: str
    product_name: str
    quantity: int
    unit_price: str
    line_total: str


class OrderOut(BaseModel):
    id: str
    code: str
    status: str
    fulfilment: str = "DELIVERY"
    payment_method: str | None = None
    # Only on responses to the browser that placed (or owns) the order.
    access_token: str | None = None
    pay_url: str | None = None
    fulfillment_status: str | None = None
    customer_facing_status: str | None = None
    delivery_status: str
    delivery_code: str | None = None
    subtotal: str
    delivery_fee: str
    total: str
    items: list[OrderItemOut]
    created_at: str

    model_config = {"from_attributes": True}


# ── Helpers ───────────────────────────────────────────────────────────────────

# The fallback when an order names no area, or names one we do not deliver to.
# It is deliberately the most expensive real zone rather than a cheap round
# number: under-quoting a delivery is a refund and a phone call, and the flat
# ₦500 this replaced was below every zone the pharmacy actually serves.
FALLBACK_DELIVERY_FEE = Decimal("2500")

# What a pickup order stores as its area and address. The shop address customers see is
# in web/lib/shop-config.ts.
PICKUP_AREA = "Pickup at the shop"


async def resolve_delivery_fee(db: AsyncSession, area: str | None) -> Decimal:
    """Fee for *area* from the delivery_zones table.

    The web checkout used to hardcode ₦500 on both sides of the wire while
    `/profile` showed the customer the real per-area prices (₦700-₦3,500) from
    this same table. One product quoting two numbers for the same delivery is
    the kind of thing that reads as "not a real pharmacy", so the price now has
    exactly one source and it is the one operations already maintain.

    Matching is case-insensitive on the zone name because the area arrives from
    a customer profile field, not from a foreign key.
    """
    if not area:
        return FALLBACK_DELIVERY_FEE

    zone = (
        await db.execute(
            select(DeliveryZone)
            .where(
                DeliveryZone.is_active.is_(True),
                func.lower(DeliveryZone.name) == area.strip().lower(),
            )
            .limit(1)
        )
    ).scalar_one_or_none()

    return Decimal(zone.fee) if zone else FALLBACK_DELIVERY_FEE


def _order_out(order: Order, *, with_access: bool = False, email: str | None = None) -> OrderOut:
    pay_url = None
    if with_access and order.payment_method == PaymentMethod.FLUTTERWAVE:
        from app.services.online_payment import PAYABLE, pay_link

        if order.status in PAYABLE:
            pay_url = pay_link(order, email)
    return OrderOut(
        id=str(order.id),
        code=order.code,
        status=order.status.value,
        fulfilment=order.fulfilment or "DELIVERY",
        payment_method=order.payment_method.value if order.payment_method else None,
        access_token=order.access_token if with_access else None,
        pay_url=pay_url,
        fulfillment_status=order.sourcing.fulfillment_status.value if order.sourcing else None,
        customer_facing_status=order.sourcing.customer_facing_status if order.sourcing else None,
        delivery_status=order.delivery_status.value,
        # The customer reads this to the rider at hand-off (only while out for delivery).
        delivery_code=order.delivery_code if order.delivery_status.value in ("PICKED_UP", "IN_TRANSIT", "NEAR_CUSTOMER") else None,
        subtotal=str(order.subtotal),
        delivery_fee=str(order.delivery_fee),
        total=str(order.total),
        items=[
            OrderItemOut(
                product_id=str(i.product_id),
                product_name=i.product_name,
                quantity=i.quantity,
                unit_price=str(i.unit_price),
                line_total=str(i.line_total),
            )
            for i in order.items
        ],
        created_at=order.created_at.isoformat(),
    )


# ── Endpoints ─────────────────────────────────────────────────────────────────

ATTRIBUTION_KEYS = (
    "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
    "landing_path", "referrer", "first_seen",
)


def clean_attribution(raw: dict | None) -> dict | None:
    """Keep only known keys, as short strings. Anything else a browser sends is dropped."""
    if not isinstance(raw, dict):
        return None
    out = {}
    for key in ATTRIBUTION_KEYS:
        val = raw.get(key)
        if isinstance(val, (str, int, float)) and str(val).strip():
            out[key] = str(val).strip()[:200]
    return out or None


async def _guest_customer(db: AsyncSession, full_name: str, phone: str, email: str | None) -> Customer:
    """The customer record for a guest order. Never issues a web session.

    A returning phone number gets the order on its existing record (so the shop sees one
    history), but the guest is NOT signed in to that account: knowing a phone number must
    never open someone's orders. The guest reaches only this order, through its token.
    """
    existing = (
        await db.execute(select(Customer).where(Customer.phone == phone).limit(1))
    ).scalar_one_or_none()
    if existing is not None:
        if not existing.full_name:
            existing.full_name = full_name
        if email and not existing.email:
            existing.email = email
        return existing
    customer = Customer(telegram_id=None, phone=phone, full_name=full_name, email=email or None)
    db.add(customer)
    await db.flush()
    db.add(CustomerPreferences(customer_id=customer.id))
    return customer


def _alert_bot(request: Request):
    return getattr(request.app.state, "bot", None)


@router.post("/orders", status_code=status.HTTP_201_CREATED)
async def create_order(
    body: CheckoutBody,
    request: Request,
    background: BackgroundTasks,
    customer: OptionalCustomer,
    db: DbSession,
) -> OrderOut:
    """Place an order from the web cart, signed in or as a guest (name + phone)."""
    if not body.items:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Cart is empty.",
        )
    try:
        payment_method = PaymentMethod(body.payment_method)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Unsupported payment method.",
        ) from exc
    if payment_method == PaymentMethod.CRYPTO:
        raise HTTPException(status_code=422, detail="Unsupported payment method.")
    if payment_method == PaymentMethod.FLUTTERWAVE:
        from app.services.online_payment import online_pay_available

        if not await online_pay_available():
            raise HTTPException(
                status_code=422,
                detail="Online payment is not available right now. Choose bank transfer.",
            )

    fulfilment = (body.fulfilment or "DELIVERY").strip().upper()
    if fulfilment not in ("DELIVERY", "PICKUP"):
        raise HTTPException(status_code=422, detail="Choose delivery or pickup.")

    email = (body.email or "").strip() or None
    if email and not is_valid_email(email):
        raise HTTPException(status_code=422, detail="Enter a valid email address, or leave it empty.")
    if customer is None:
        full_name = (body.full_name or "").strip()
        phone = (body.phone or "").strip()
        if not full_name:
            raise HTTPException(status_code=422, detail="Enter your name.")
        if not is_valid_phone(phone):
            raise HTTPException(status_code=422, detail="Enter a phone number we can call or WhatsApp.")
        customer = await _guest_customer(db, full_name, phone, email)
        contact_name, contact_phone = full_name, phone
    else:
        contact_name = (body.full_name or "").strip() or customer.full_name
        contact_phone = (body.phone or "").strip() or customer.phone
        email = email or customer.email

    if fulfilment == "DELIVERY" and not (body.delivery_address or "").strip():
        raise HTTPException(status_code=422, detail="Enter a delivery address, or choose pickup at the shop.")

    # Resolve products + prices
    try:
        product_ids = [UUID(item.product_id) for item in body.items]
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="One or more products are unavailable.") from exc
    products = (
        await db.execute(
            select(Product).where(Product.id.in_(product_ids), Product.is_listed == True)  # noqa: E712
        )
    ).scalars().all()

    if len(products) != len(body.items):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="One or more products are unavailable.",
        )

    product_map = {p.id: p for p in products}

    subtotal = Decimal("0")
    quote_items: list[QuoteItem] = []
    service_cart: list[dict] = []

    for ci in body.items:
        pid = UUID(ci.product_id)
        p = product_map[pid]
        if ci.quantity < 1 or ci.quantity > 100:
            raise HTTPException(status_code=422, detail=f"Check the quantity for {p.name}.")
        if p.pricing is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{p.name} has no price set.",
            )
        unit_price = p.pricing.selling_price
        line_total = unit_price * ci.quantity
        subtotal += line_total
        quote_items.append(
            QuoteItem(name=p.name, quantity=ci.quantity, selling_price=unit_price)
        )
        service_cart.append(
            {
                "product_id": str(pid),
                "name": p.name,
                "unit_price": str(unit_price),
                "qty": ci.quantity,
                "requires_prescription": p.requires_prescription,
            }
        )

    if fulfilment == "PICKUP":
        delivery_area = PICKUP_AREA
        delivery_fee = Decimal("0")
        delivery_address = PICKUP_AREA
    else:
        # `customer.delivery_area` used to be read straight off the model here. There
        # is no such attribute - the area lives in the `addresses` JSONB list and has
        # an accessor for exactly that reason - so every web order raised
        # AttributeError and 500'd. Go through the accessor.
        delivery_area = body.delivery_area or get_delivery_area(customer)
        delivery_fee = await resolve_delivery_fee(db, delivery_area)
        delivery_address = (body.delivery_address or "").strip()

    quote = quote_order(
        quote_items,
        delivery_fee,
        FeeConfig(),
        payment_method,
    )

    order = await create_order_record(
        db,
        customer_id=customer.id,
        cart=service_cart,
        quote=quote,
        delivery={
            "full_name": contact_name,
            "phone": contact_phone,
            "address": delivery_address,
            "area": delivery_area,
            "note": (body.delivery_note or "").strip() or None,
        },
        payment_method=payment_method,
    )
    order.fulfilment = fulfilment
    order.access_token = secrets.token_urlsafe(32)
    order.attribution = clean_attribution(body.attribution)
    order.heard_about = (body.heard_about or "").strip()[:120] or None
    await db.flush()
    out = _order_out(order, with_access=True, email=email)
    await db.commit()

    bot = _alert_bot(request)
    if bot is not None:
        from app.services.web_alerts import alert_new_web_order

        background.add_task(alert_new_web_order, bot, order.id)
    return out


@router.get("/orders")
async def list_orders(
    customer: CurrentCustomer,
    db: DbSession,
) -> list[OrderOut]:
    """List all orders for the authenticated customer, newest first."""
    rows = (
        await db.execute(
            select(Order)
            .where(Order.customer_id == customer.id)
            .order_by(Order.created_at.desc())
        )
    ).scalars().all()
    return [_order_out(r) for r in rows]


@router.get("/orders/{order_id}")
async def get_order(
    order_id: UUID,
    customer: CurrentCustomer,
    db: DbSession,
) -> OrderOut:
    order = (
        await db.execute(
            select(Order).where(
                Order.id == order_id,
                Order.customer_id == customer.id,
            )
        )
    ).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found.")
    return _order_out(order)


# ── Order page by code (guest or signed in) ──────────────────────────────────

class PaymentOptionsOut(BaseModel):
    bank_accounts: list[dict]
    online_available: bool


@router.get("/payment-options")
async def payment_options() -> PaymentOptionsOut:
    """What checkout and the order page offer.

    Bank accounts come from the same BANK_ACCOUNTS setting the Telegram bot already
    shows customers. "Pay online" is offered only while the bigquivdigitals.com payment
    flow answers (app/services/online_payment.py).
    """
    from app.services.online_payment import online_pay_available

    return PaymentOptionsOut(
        bank_accounts=get_settings().bank_account_list,
        online_available=await online_pay_available(),
    )


class AccessBody(BaseModel):
    t: str | None = Field(default=None, max_length=128)


class ProofBody(AccessBody):
    file_b64: str = Field(max_length=8_000_000)
    content_type: str = Field(default="image/jpeg", max_length=60)
    filename: str = Field(default="proof.jpg", max_length=120)


async def _order_by_code(db: AsyncSession, code: str, token: str | None, customer: Customer | None) -> Order:
    """The order, if this browser may see it: its access token, or the signed-in owner."""
    order = (
        await db.execute(select(Order).where(Order.code == code.strip().upper()))
    ).scalar_one_or_none()
    allowed = order is not None and (
        (token and order.access_token and secrets.compare_digest(token, order.access_token))
        or (customer is not None and order.customer_id == customer.id)
    )
    if not allowed:
        # Same answer for "no such order" and "not yours", so codes cannot be probed.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found.")
    return order


@router.get("/orders/code/{code}")
async def get_order_by_code(
    code: str,
    customer: OptionalCustomer,
    db: DbSession,
    t: str | None = None,
) -> OrderOut:
    order = await _order_by_code(db, code, t, customer)
    owner = customer if customer is not None else await db.get(Customer, order.customer_id)
    email = owner.email if owner is not None else None
    return _order_out(order, with_access=True, email=email)


ALLOWED_PROOF_TYPES = {
    "image/jpeg": True, "image/jpg": True, "image/png": True, "image/webp": True,
    "image/heic": False, "application/pdf": False,
}
MAX_PROOF_BYTES = 6 * 1024 * 1024


@router.post("/orders/code/{code}/proof", status_code=status.HTTP_201_CREATED)
async def upload_payment_proof(
    code: str,
    body: ProofBody,
    request: Request,
    background: BackgroundTasks,
    customer: OptionalCustomer,
    db: DbSession,
) -> OrderOut:
    """Bank transfer proof from the order page. Goes to the shop on Telegram instantly."""
    order = await _order_by_code(db, code, body.t, customer)
    ctype = body.content_type.lower().strip()
    if ctype not in ALLOWED_PROOF_TYPES:
        raise HTTPException(status_code=422, detail="Send a photo, screenshot or PDF of the receipt.")
    raw = body.file_b64.split(",", 1)[1] if body.file_b64.startswith("data:") else body.file_b64
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail="That file could not be read. Try another.") from exc
    if not data or len(data) > MAX_PROOF_BYTES:
        raise HTTPException(status_code=422, detail="The file must be under 6 MB.")
    if order.status not in (OrderStatus.NEW, OrderStatus.AWAITING_PAYMENT, OrderStatus.PAYMENT_SUBMITTED):
        raise HTTPException(status_code=409, detail="This order is already paid or closed.")

    file_id = None
    bot = _alert_bot(request)
    if bot is not None:
        from app.services.web_alerts import SHOP_FRONT, send_staff_file

        caption = (
            f"💳 Payment proof for {order.code} (website), total ₦{order.total:,.0f}.\n"
            "Check the account, then approve it in the bot (Payments)."
        )
        file_id = await send_staff_file(bot, SHOP_FRONT, data, body.filename or "proof", caption, ALLOWED_PROOF_TYPES[ctype])

    from app.services import orders as orders_svc

    db.add(
        Payment(
            order_id=order.id,
            method=PaymentMethod.BANK_TRANSFER,
            amount=order.total,
            proof_file_id=file_id,
            note="Uploaded on the website" + ("" if file_id else " (could not reach staff on Telegram)"),
        )
    )
    order.payment_method = PaymentMethod.BANK_TRANSFER
    if order.status != OrderStatus.PAYMENT_SUBMITTED:
        await orders_svc.transition_status(db, order, OrderStatus.PAYMENT_SUBMITTED, "customer", "Proof uploaded on website")
    await db.flush()
    out = _order_out(order, with_access=True)
    await db.commit()

    if bot is not None:
        from app.services.alerts import alert_payment_submitted

        background.add_task(alert_payment_submitted, bot, order.id)
    return out


@router.post("/orders/code/{code}/check-payment")
async def check_online_payment(
    code: str,
    body: AccessBody,
    request: Request,
    background: BackgroundTasks,
    customer: OptionalCustomer,
    db: DbSession,
) -> OrderOut:
    """Called by the order page after the customer returns from paying online.

    Asks the payment site whether this order was paid and marks it paid only if the amount
    covers the order total. The worker runs the same check every few minutes.
    """
    from app.services.online_payment import check_and_apply

    order = await _order_by_code(db, code, body.t, customer)
    newly_paid, amount, blocked = await check_and_apply(db, order)
    await db.flush()
    await db.refresh(order)
    out = _order_out(order, with_access=True)
    await db.commit()
    bot = _alert_bot(request)
    if newly_paid and bot is not None:
        from app.services.web_alerts import alert_online_payment_confirmed

        background.add_task(alert_online_payment_confirmed, bot, order.id, amount, blocked)
    return out
