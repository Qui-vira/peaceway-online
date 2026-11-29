"""Web prescription submission - text + optional base64 image or PDF."""
from __future__ import annotations

import base64
import binascii
from html import escape

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.api.deps import CurrentCustomer, DbSession
from app.core.logging import get_logger
from app.models.ops import Prescription

router = APIRouter(tags=["prescriptions"])
log = get_logger("web_prescriptions")

MAX_RX_BYTES = 8 * 1024 * 1024


class SubmitPrescriptionBody(BaseModel):
    description: str = Field(max_length=4000)
    # base64-encoded image/PDF (optional, sent from the browser)
    file_b64: str | None = Field(default=None, max_length=12_000_000)
    file_type: str = "image"  # image | document


class PrescriptionOut(BaseModel):
    id: str
    review_status: str
    created_at: str

    model_config = {"from_attributes": True}


@router.post("/prescriptions", status_code=status.HTTP_201_CREATED)
async def submit_prescription(
    body: SubmitPrescriptionBody,
    request: Request,
    background: BackgroundTasks,
    customer: CurrentCustomer,
    db: DbSession,
) -> PrescriptionOut:
    """Submit a prescription via the web app and send it to the pharmacists on Telegram now.

    The file used to be thrown away: only the first 30 characters of the base64 were kept
    in `note`, so a website prescription reached nobody. It is now sent to the
    pharmacists (owner always, staff group when set) and the Telegram file_id is stored
    in `file_id`, exactly as the bot's own prescription flow stores it, so it opens in
    Pharmacist Inbox like any other prescription. With no file, `file_id` keeps the old
    "web:<description>" sentinel.
    """
    description = body.description.strip()[:1000]
    slug = description[:40].replace(" ", "_") if description else "web_submission"
    file_id = f"web:{slug}"
    file_type = "document" if body.file_type == "document" else "image"

    data: bytes | None = None
    if body.file_b64:
        raw = body.file_b64.split(",", 1)[1] if body.file_b64.startswith("data:") else body.file_b64
        try:
            data = base64.b64decode(raw, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(status_code=422, detail="That file could not be read. Try another photo or PDF.") from exc
        if not data or len(data) > MAX_RX_BYTES:
            raise HTTPException(status_code=422, detail="The file must be under 8 MB.")

    bot = getattr(request.app.state, "bot", None)
    who = f"{escape(customer.full_name or 'customer')} · {escape(customer.phone or '-')}"
    caption = (
        "📄 <b>New prescription (website)</b>\n"
        f"From: {who}\n"
        + (f"Note: {escape(description[:600])}\n" if description else "")
        + "Review in the bot: Pharmacist Inbox → Prescriptions."
    )
    if data is not None and bot is not None:
        from app.services.web_alerts import PHARMACISTS, send_staff_file

        sent = await send_staff_file(
            bot, PHARMACISTS, data,
            "prescription.pdf" if file_type == "document" else "prescription.jpg",
            caption, as_photo=(file_type == "image"),
        )
        if sent:
            file_id = sent
        else:
            log.warning("rx_file_not_delivered", customer=str(customer.id))

    rx = Prescription(
        customer_id=customer.id,
        file_id=file_id,
        file_type=file_type,
        review_status="PENDING",
        note=description or None,
    )
    db.add(rx)
    await db.flush()
    out = PrescriptionOut(
        id=str(rx.id),
        review_status=rx.review_status,
        created_at=rx.created_at.isoformat(),
    )

    if data is None and bot is not None:
        from app.services.web_alerts import PHARMACISTS, send_staff_text

        background.add_task(send_staff_text, bot, PHARMACISTS, caption)
    return out
