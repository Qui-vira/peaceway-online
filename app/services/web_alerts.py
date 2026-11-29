"""Instant shop alerts for everything a customer does on the website.

Before this, web orders, web prescriptions, web medicine requests and web pharmacist
questions were saved silently: staff saw them only if they happened to open the panel.
This reuses the bot's own alert path, unchanged: `notify_roles` (Telegram DM to every
active admin in the role, System Owner always, plus email when SMTP is set) and the
recipients from `recipients_for_roles` (admin table + OWNER_TELEGRAM_IDS). Each alert is
also posted to STAFF_GROUP_CHAT_ID when that is set.

Every function here is best-effort: a Telegram failure is logged and never fails the
customer's request.
"""
from __future__ import annotations

from uuid import UUID

from aiogram import Bot
from aiogram.types import BufferedInputFile

from app.core import rbac
from app.core.config import get_settings
from app.core.logging import get_logger
from app.services.rbac_service import recipients_for_roles

log = get_logger("web_alerts")

PHARMACISTS = {rbac.LEAD_PHARMACIST, rbac.PHARMACIST_ADMIN}
SHOP_FRONT = {rbac.SALES_SUPPORT, rbac.FINANCE}


def _group_chat_id() -> int | None:
    raw = (get_settings().staff_group_chat_id or "").strip()
    try:
        return int(raw) if raw else None
    except ValueError:
        return None


async def _chat_ids(roles: set[str]) -> list[int]:
    ids, _emails = await recipients_for_roles(set(roles) | {rbac.SYSTEM_OWNER})
    out = sorted(ids)
    group = _group_chat_id()
    if group is not None and group not in out:
        out.append(group)
    return out


async def send_staff_text(bot: Bot, roles: set[str], text: str) -> bool:
    """DM the roles (owner always) and post to the staff group. True if anyone got it."""
    delivered = False
    for chat_id in await _chat_ids(roles):
        try:
            await bot.send_message(chat_id, text)
            delivered = True
        except Exception as exc:  # noqa: BLE001
            log.error("web_alert_dm_failed", chat_id=chat_id, error=str(exc))
    if not delivered:
        log.warning("web_alert_not_delivered", note="No staff reachable. Staff must /start the bot; owner sets OWNER_TELEGRAM_IDS.")
    return delivered


async def send_staff_file(
    bot: Bot, roles: set[str], data: bytes, filename: str, caption: str, as_photo: bool
) -> str | None:
    """Send a customer's file to staff. Returns the Telegram file_id of the first copy sent.

    That file_id is what the bot's own flows store (Payment.proof_file_id,
    Prescription.file_id), so a website upload opens in the staff panel exactly like a
    bot upload.
    """
    file_id: str | None = None
    for chat_id in await _chat_ids(roles):
        try:
            media = file_id or BufferedInputFile(data, filename=filename)
            if as_photo:
                msg = await bot.send_photo(chat_id, media, caption=caption[:1000])
                file_id = file_id or msg.photo[-1].file_id
            else:
                msg = await bot.send_document(chat_id, media, caption=caption[:1000])
                file_id = file_id or (msg.document.file_id if msg.document else None)
        except Exception as exc:  # noqa: BLE001
            log.error("web_alert_file_failed", chat_id=chat_id, error=str(exc))
    if file_id is None:
        log.warning("web_alert_file_not_delivered", filename=filename)
    return file_id


def _fulfilment_line(order) -> str:
    if getattr(order, "fulfilment", "DELIVERY") == "PICKUP":
        return "🏪 <b>Pickup at the shop</b>"
    return "🚚 Delivery"


async def alert_new_web_order(bot: Bot, order_id: UUID) -> None:
    """A website order was placed: shop front + finance (owner always), with action buttons."""
    from app.services.alerts import _load_order, notify_roles

    order = await _load_order(order_id)
    if order is None:
        return
    method = order.payment_method.value if order.payment_method else "-"
    extra = [f"🛒 <b>New website order</b>", _fulfilment_line(order), f"Payment: {method}"]
    if order.heard_about:
        extra.append(f"Heard about us: {order.heard_about}")
    src = (order.attribution or {}).get("utm_source") if isinstance(order.attribution, dict) else None
    if src:
        camp = (order.attribution or {}).get("utm_campaign") or ""
        extra.append(f"Campaign: {src}{' / ' + camp if camp else ''}")
    header = "\n".join(extra)
    try:
        await notify_roles(bot, order, SHOP_FRONT, header)
    except Exception as exc:  # noqa: BLE001
        log.error("web_order_alert_failed", order=order.code, error=str(exc))
    group = _group_chat_id()
    if group is not None:
        from app.services.alerts import order_summary

        try:
            await bot.send_message(group, f"{header}\n\n{order_summary(order)}")
        except Exception as exc:  # noqa: BLE001
            log.error("web_order_group_failed", error=str(exc))


async def alert_web_payment_proof(bot: Bot, order_id: UUID, data: bytes, filename: str, as_photo: bool) -> str | None:
    """A customer uploaded a bank transfer proof on the website."""
    from app.services.alerts import alert_payment_submitted, _load_order

    order = await _load_order(order_id)
    if order is None:
        return None
    caption = f"💳 Payment proof for {order.code} (website), ₦{order.total:,.0f}. Check the account, then approve in the bot."
    file_id = await send_staff_file(bot, SHOP_FRONT, data, filename, caption, as_photo)
    try:
        await alert_payment_submitted(bot, order_id)
    except Exception as exc:  # noqa: BLE001
        log.error("web_proof_alert_failed", error=str(exc))
    return file_id


async def alert_online_payment_confirmed(bot: Bot, order_id: UUID, amount, blocked_by_rx: bool) -> None:
    from app.services.alerts import _load_order, notify_roles

    order = await _load_order(order_id)
    if order is None:
        return
    header = f"✅ <b>Paid online</b> ₦{amount:,.0f} (Flutterwave, verified)"
    roles = {rbac.PACKAGING} | SHOP_FRONT
    if blocked_by_rx:
        header += "\n💊 Prescription items: a pharmacist must clear them before packing."
        roles |= PHARMACISTS
    else:
        header += "\nReady to package."
    try:
        await notify_roles(bot, order, roles, header)
    except Exception as exc:  # noqa: BLE001
        log.error("online_paid_alert_failed", error=str(exc))
    group = _group_chat_id()
    if group is not None:
        try:
            await bot.send_message(group, f"{header}\nOrder {order.code}")
        except Exception as exc:  # noqa: BLE001
            log.error("online_paid_group_failed", error=str(exc))
