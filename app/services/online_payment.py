"""'Pay online' for website orders, through the owner's Flutterwave account on bigquivdigitals.com.

Owner, 29 Nov 2026: "My website already uses my Flutterwave. You can just extend it to
Peaceway." So the Flutterwave keys stay in that project and never come here:

1. "Pay online" sends the customer to ONLINE_PAY_URL with the order code and total.
2. That site opens the Flutterwave popup, verifies the charge server-side and records it.
3. Peaceway asks ONLINE_PAY_STATUS_URL?ref=<code>, which answers only
   {paid, amount, currency, paid_at}, and marks the order paid ONLY when paid is true,
   the currency is NGN and the amount covers THIS order's total. The amount in the pay
   link came from a URL, so this check is the one that decides.

It runs when the customer lands back on the order page and from the worker every few
minutes (app.scheduler.jobs.check_online_payments), so a closed tab still gets confirmed.
"""
from __future__ import annotations

import time
from decimal import Decimal, InvalidOperation
from urllib.parse import urlencode

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.logging import get_logger
from app.models import Order, OrderStatus, Payment, PaymentMethod
from app.models.payments import PaymentStatus

log = get_logger("online_payment")

# Orders still waiting for money. PAYMENT_SUBMITTED covers a customer who uploaded a
# bank proof and then paid online instead.
PAYABLE = (OrderStatus.NEW, OrderStatus.AWAITING_PAYMENT, OrderStatus.PAYMENT_SUBMITTED)

PROVIDER_PREFIX = "bigquivdigitals:"

_reach_cache: dict[str, float | bool] = {"at": 0.0, "ok": False}
REACH_TTL_S = 300


def pay_link(order: Order, email: str | None = None) -> str | None:
    base = (get_settings().online_pay_url or "").strip()
    if not base:
        return None
    params = {
        "ref": order.code,
        "amount": f"{order.total:.2f}",
        "name": order.delivery_name or "",
        "phone": order.delivery_phone or "",
    }
    if email:
        params["email"] = email
    return f"{base}?{urlencode(params)}"


async def fetch_status(code: str, client: httpx.AsyncClient | None = None) -> dict | None:
    """The status route's answer for *code*, or None when it could not be read."""
    url = (get_settings().online_pay_status_url or "").strip()
    if not url:
        return None
    own = client is None
    client = client or httpx.AsyncClient(timeout=8.0)
    try:
        res = await client.get(url, params={"ref": code})
        if res.status_code != 200:
            return None
        body = res.json()
        return body if isinstance(body, dict) and "paid" in body else None
    except Exception as exc:  # noqa: BLE001
        log.warning("online_pay_status_failed", error=str(exc))
        return None
    finally:
        if own:
            await client.aclose()


async def online_pay_available() -> bool:
    """True when the bigquivdigitals flow answers. Cached 5 minutes.

    "Pay online" is offered only while this is true, so if that site or its route is
    down, customers see bank transfer and WhatsApp instead of a dead button.
    """
    if not (get_settings().online_pay_url or "").strip():
        return False
    now = time.monotonic()
    if now - float(_reach_cache["at"]) < REACH_TTL_S and _reach_cache["at"]:
        return bool(_reach_cache["ok"])
    # A well-formed ref that no order uses: the answer is always {"paid": false, ...}.
    ok = (await fetch_status("PW-ZZZZZZ")) is not None
    _reach_cache.update(at=now, ok=ok)
    return ok


def covers_order(state: dict | None, order: Order) -> Decimal | None:
    """The paid amount when *state* proves this order is paid in full, else None."""
    if not state or state.get("paid") is not True:
        return None
    if str(state.get("currency") or "").upper() != "NGN":
        return None
    try:
        amount = Decimal(str(state.get("amount")))
    except (InvalidOperation, TypeError):
        return None
    if not amount.is_finite() or amount < Decimal(order.total):
        return None
    return amount


async def apply_paid_state(session: AsyncSession, order_id, state: dict | None) -> tuple[bool, Decimal | None, bool]:
    """Mark the order paid if *state* covers it. Returns (newly_paid, amount, blocked_by_rx).

    Locks the order row so the return page and the worker cannot both confirm it.
    """
    from app.services.payments_admin import approve_payment, rx_blocks_payment
    from app.services import orders as orders_svc

    order = (
        await session.execute(select(Order).where(Order.id == order_id).with_for_update())
    ).scalar_one_or_none()
    if order is None or order.status not in PAYABLE:
        return False, None, False
    amount = covers_order(state, order)
    if amount is None:
        return False, None, False

    ref = PROVIDER_PREFIX + order.code
    already = (
        await session.execute(
            select(Payment).where(Payment.order_id == order.id, Payment.provider_ref == ref)
        )
    ).scalar_one_or_none()
    if already is not None and already.status == PaymentStatus.APPROVED:
        return False, None, False

    payment = already or Payment(order_id=order.id, method=PaymentMethod.FLUTTERWAVE, amount=amount, provider_ref=ref)
    payment.amount = amount
    payment.note = f"Flutterwave via bigquivdigitals.com, paid_at {state.get('paid_at')}"
    if already is None:
        session.add(payment)
    order.payment_method = PaymentMethod.FLUTTERWAVE

    blocked = rx_blocks_payment(order)
    if blocked:
        # Money is verified, but prescription items still need a pharmacist. Record the
        # payment and flag it; a pharmacist clears the Rx, then staff approve as usual.
        payment.status = PaymentStatus.PENDING
        payment.verified_by = "flutterwave (verified, awaiting Rx)"
        if order.status != OrderStatus.PAYMENT_SUBMITTED:
            await orders_svc.transition_status(
                session, order, OrderStatus.PAYMENT_SUBMITTED, "flutterwave", "Paid online, verified; Rx review pending"
            )
    else:
        ok, _err = await approve_payment(session, order, payment, "flutterwave")
        if not ok:
            return False, None, False
    await session.flush()
    return True, amount, blocked


async def check_and_apply(session: AsyncSession, order: Order) -> tuple[bool, Decimal | None, bool]:
    if order.status not in PAYABLE:
        return False, None, False
    state = await fetch_status(order.code)
    return await apply_paid_state(session, order.id, state)
