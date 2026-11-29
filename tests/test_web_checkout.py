"""Website checkout: guest orders, pickup, attribution, the order page by code, bank proof,
and "Pay online" through the bigquivdigitals.com status route. No network, no Telegram.
"""
from __future__ import annotations

import base64
from decimal import Decimal
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.deps import get_db
from app.main import app
from app.models import Base, Customer, Order, OrderStatus, Payment, Product, ProductPricing
from app.services import online_payment


@pytest_asyncio.fixture
async def env():
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def _override_get_db():
        async with maker() as s:
            try:
                yield s
                await s.commit()
            except Exception:
                await s.rollback()
                raise

    app.dependency_overrides[get_db] = _override_get_db
    async with maker() as s:
        pid = uuid4()
        s.add(Product(id=pid, name="AC-Ibu 200", generic_name="Ibuprofen", is_listed=True))
        s.add(ProductPricing(product_id=pid, cost_price=Decimal("300"), selling_price=Decimal("500"), stock_qty=10, is_in_stock=True))
        await s.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client, maker, str(pid)
    app.dependency_overrides.clear()
    await engine.dispose()


def _guest(pid: str, **over) -> dict:
    body = {
        "items": [{"product_id": pid, "quantity": 2}],
        "fulfilment": "PICKUP",
        "full_name": "Ada Obi",
        "phone": "0803 000 0000",
        "payment_method": "BANK_TRANSFER",
        "heard_about": "Instagram",
        "attribution": {"utm_source": "ig", "utm_campaign": "day3", "evil": "<script>"},
    }
    body.update(over)
    return body


@pytest.mark.asyncio
async def test_guest_pickup_order_needs_no_account(env):
    client, maker, pid = env
    r = await client.post("/api/v1/orders", json=_guest(pid))
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["fulfilment"] == "PICKUP"
    assert Decimal(out["delivery_fee"]) == 0
    assert Decimal(out["total"]) == Decimal("1000")
    assert out["access_token"] and len(out["access_token"]) >= 32
    assert "pw_session" not in r.cookies, "a guest is never signed in"
    async with maker() as s:
        order = (await s.execute(select(Order))).scalar_one()
        assert order.attribution == {"utm_source": "ig", "utm_campaign": "day3"}
        assert order.heard_about == "Instagram"
        assert order.delivery_phone == "0803 000 0000"


@pytest.mark.asyncio
async def test_guest_needs_name_and_phone_and_delivery_needs_address(env):
    client, _maker, pid = env
    assert (await client.post("/api/v1/orders", json=_guest(pid, phone=""))).status_code == 422
    assert (await client.post("/api/v1/orders", json=_guest(pid, full_name=" "))).status_code == 422
    r = await client.post("/api/v1/orders", json=_guest(pid, fulfilment="DELIVERY", delivery_address=""))
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_guest_with_known_phone_does_not_open_that_account(env):
    client, maker, pid = env
    async with maker() as s:
        s.add(Customer(telegram_id=None, phone="0803 000 0000", full_name="Existing", web_session_token="old-token"))
        await s.commit()
    r = await client.post("/api/v1/orders", json=_guest(pid))
    assert r.status_code == 201
    assert "pw_session" not in r.cookies
    # The existing account's other orders stay private: /orders needs its own session.
    assert (await client.get("/api/v1/orders")).status_code == 401


@pytest.mark.asyncio
async def test_order_page_by_code_needs_the_token(env):
    client, _maker, pid = env
    out = (await client.post("/api/v1/orders", json=_guest(pid))).json()
    ok = await client.get(f"/api/v1/orders/code/{out['code']}", params={"t": out["access_token"]})
    assert ok.status_code == 200 and ok.json()["code"] == out["code"]
    assert (await client.get(f"/api/v1/orders/code/{out['code']}", params={"t": "wrong"})).status_code == 404
    assert (await client.get(f"/api/v1/orders/code/{out['code']}")).status_code == 404


@pytest.mark.asyncio
async def test_bank_proof_moves_order_to_payment_submitted(env):
    client, maker, pid = env
    out = (await client.post("/api/v1/orders", json=_guest(pid))).json()
    proof = base64.b64encode(b"\xff\xd8\xff fake jpeg").decode()
    r = await client.post(
        f"/api/v1/orders/code/{out['code']}/proof",
        json={"t": out["access_token"], "file_b64": proof, "content_type": "image/jpeg"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "PAYMENT_SUBMITTED"
    async with maker() as s:
        pay = (await s.execute(select(Payment))).scalar_one()
        assert pay.amount == Decimal("1000.00")
    bad = await client.post(
        f"/api/v1/orders/code/{out['code']}/proof",
        json={"t": out["access_token"], "file_b64": proof, "content_type": "text/html"},
    )
    assert bad.status_code == 422


@pytest.mark.asyncio
async def test_pay_online_refused_while_the_flow_is_unreachable(env, monkeypatch):
    client, _maker, pid = env

    async def down():
        return False

    monkeypatch.setattr(online_payment, "online_pay_available", down)
    r = await client.post("/api/v1/orders", json=_guest(pid, payment_method="FLUTTERWAVE"))
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_pay_online_marks_paid_only_when_amount_covers_total(env, monkeypatch):
    client, maker, pid = env

    async def up():
        return True

    monkeypatch.setattr(online_payment, "online_pay_available", up)
    out = (await client.post("/api/v1/orders", json=_guest(pid, payment_method="FLUTTERWAVE"))).json()
    assert out["pay_url"].startswith("https://bigquivdigitals.com/pay/peaceway?ref=" + out["code"])
    assert f"amount={out['total']}" in out["pay_url"] or "amount=1000.00" in out["pay_url"]

    answers = {"state": {"paid": True, "amount": 999, "currency": "NGN", "paid_at": "2026-11-29T10:00:00Z"}}

    async def fake_status(code, client=None):
        return answers["state"]

    monkeypatch.setattr(online_payment, "fetch_status", fake_status)
    t = {"t": out["access_token"]}
    under = await client.post(f"/api/v1/orders/code/{out['code']}/check-payment", json=t)
    assert under.status_code == 200 and under.json()["status"] == "AWAITING_PAYMENT", "underpaid stays unpaid"

    answers["state"] = {"paid": True, "amount": 1000, "currency": "USD", "paid_at": None}
    assert (await client.post(f"/api/v1/orders/code/{out['code']}/check-payment", json=t)).json()["status"] == "AWAITING_PAYMENT"

    answers["state"] = {"paid": True, "amount": 1000, "currency": "NGN", "paid_at": "2026-11-29T10:00:00Z"}
    paid = await client.post(f"/api/v1/orders/code/{out['code']}/check-payment", json=t)
    assert paid.json()["status"] == "PROCESSING", "OTC order paid in full goes to packaging"
    assert paid.json()["pay_url"] is None

    # A second check is a no-op: one payment row, still processing.
    await client.post(f"/api/v1/orders/code/{out['code']}/check-payment", json=t)
    async with maker() as s:
        rows = (await s.execute(select(Payment))).scalars().all()
        assert len(rows) == 1 and rows[0].provider_ref == "bigquivdigitals:" + out["code"]
        order = (await s.execute(select(Order))).scalar_one()
        assert order.status == OrderStatus.PROCESSING


def test_covers_order_fails_closed():
    o = Order(code="PW-AAAAAA", total=Decimal("1000"))
    assert online_payment.covers_order(None, o) is None
    assert online_payment.covers_order({"paid": False, "amount": 5000, "currency": "NGN"}, o) is None
    assert online_payment.covers_order({"paid": True, "amount": "x", "currency": "NGN"}, o) is None
    assert online_payment.covers_order({"paid": "true", "amount": 1000, "currency": "NGN"}, o) is None
    assert online_payment.covers_order({"paid": True, "amount": 1000, "currency": "NGN"}, o) == Decimal("1000")


@pytest.mark.asyncio
async def test_payment_options_lists_bank_accounts(env, monkeypatch):
    client, _maker, _pid = env

    async def down():
        return False

    monkeypatch.setattr(online_payment, "online_pay_available", down)
    r = await client.get("/api/v1/payment-options")
    assert r.status_code == 200
    assert r.json()["online_available"] is False
    assert isinstance(r.json()["bank_accounts"], list)
