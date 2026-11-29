"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, Copy, MapPin, MessageCircle, Upload } from "lucide-react";
import { isNotFound } from "@/lib/api";
import {
  checkOnlinePayment,
  getOrderByCode,
  getPaymentOptions,
  uploadPaymentProof,
  type BankAccount,
  type Order,
} from "@/lib/api/orders";
import { orderToken } from "@/lib/attribution";
import { shopConfig, whatsappLink } from "@/lib/shop-config";
import { AppShell } from "@/components/app/app-shell";
import { LoadFailed, Spinner } from "@/components/app/ui";
import { usePageTitle } from "@/components/app/page-title";
import { trackPixel } from "@/components/providers/meta-pixel";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(52,217,138,0.5)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c09]";

const STATUS_LABEL: Record<string, string> = {
  NEW: "Order received",
  AWAITING_PAYMENT: "Awaiting payment",
  PAYMENT_SUBMITTED: "Payment proof received",
  PAYMENT_APPROVED: "Payment confirmed",
  PROCESSING: "Paid, being prepared",
  DISPATCHED: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  REJECTED: "Payment not accepted",
};

const PAYABLE = ["NEW", "AWAITING_PAYMENT"];
const card = "mx-5 rounded-2xl border border-white/8 bg-white/[0.04] px-4 py-4";
const head = "mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#b1bdb0]";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * Phone photos of receipts are often 4-8 MB. Shrink large images to 1600 px JPEG before
 * upload so they pass the site's proxy quickly on a mobile connection. PDFs go as they are.
 */
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size < 1_500_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], "receipt.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

function OrderPageContent() {
  const params = useParams();
  const search = useSearchParams();
  const code = String(params?.ref ?? "").toUpperCase();
  const justPlaced = search?.get("placed") === "1";
  const returnedFromPay = search?.get("paid") === "1";

  const [token, setToken] = useState<string | undefined>(undefined);
  const [order, setOrder] = useState<Order | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [checking, setChecking] = useState(false);
  const [proofState, setProofState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [proofError, setProofError] = useState("");
  const [copied, setCopied] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  usePageTitle(order ? `Order ${order.code}` : "Order");

  const load = useCallback(async () => {
    const t = orderToken(code);
    setToken(t);
    try {
      const o = await getOrderByCode(code, t);
      setOrder(o);
      setState("ready");
      return o;
    } catch (e) {
      setState(isNotFound(e) ? "missing" : "failed");
      return null;
    }
  }, [code]);

  useEffect(() => {
    void load();
    getPaymentOptions()
      .then((o) => setAccounts(o.bank_accounts))
      .catch(() => setAccounts([]));
  }, [load]);

  // Back from the payment page: ask the payment site now, then a few more times while
  // Flutterwave settles. The worker keeps checking every few minutes after that.
  useEffect(() => {
    if (!returnedFromPay || state !== "ready" || !order || !PAYABLE.includes(order.status)) return;
    let cancelled = false;
    let tries = 0;
    setChecking(true);
    const tick = async () => {
      tries += 1;
      try {
        const o = await checkOnlinePayment(code, token);
        if (cancelled) return;
        setOrder(o);
        if (!PAYABLE.includes(o.status)) {
          setChecking(false);
          trackPixel("Purchase", { currency: "NGN", value: Number(o.total) });
          return;
        }
      } catch {
        // keep trying
      }
      if (tries < 8 && !cancelled) setTimeout(tick, 5000);
      else setChecking(false);
    };
    void tick();
    return () => {
      cancelled = true;
    };
    // Run once per landing, not on every order update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnedFromPay, state]);

  async function sendProof(original: File) {
    setProofError("");
    const file = await shrinkImage(original);
    if (file.size > 6 * 1024 * 1024) {
      setProofError("The file must be under 6 MB. A screenshot works.");
      return;
    }
    setProofState("sending");
    try {
      const o = await uploadPaymentProof(code, {
        t: token,
        file_b64: await fileToBase64(file),
        content_type: file.type || "image/jpeg",
        filename: file.name || "proof.jpg",
      });
      setOrder(o);
      setProofState("sent");
    } catch (e) {
      const detail = typeof e === "object" && e && "detail" in e ? String((e as { detail: unknown }).detail) : "";
      setProofError(detail || "We couldn't upload that. Try again, or send it on WhatsApp.");
      setProofState("error");
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(""), 1500);
    } catch {
      // clipboard blocked; the number is on screen
    }
  }

  if (state === "loading") return <AppShell><Spinner /></AppShell>;

  if (state === "failed")
    return (
      <AppShell back={{ fallbackHref: "/shop" }}>
        <div className="px-5 pt-6">
          <LoadFailed what="this order" onRetry={() => window.location.reload()} />
        </div>
      </AppShell>
    );

  if (state === "missing" || !order)
    return (
      <AppShell back={{ fallbackHref: "/shop" }}>
        <div className="mx-auto flex max-w-md flex-col gap-4 px-5 py-16 text-center">
          <h1 className="font-syne text-[20px] font-bold text-white">Order {code}</h1>
          <p className="text-[14px] text-[#b1bdb0]">
            This order opens in the browser it was placed from. Track it with your order code and phone
            number, or message the shop.
          </p>
          <Link href={`/track?code=${encodeURIComponent(code)}`} className="text-[14px] font-semibold text-emerald-400 hover:underline">Track this order</Link>
          <a href={whatsappLink(`Hello Peaceway, I want to ask about order ${code}`)} target="_blank" rel="noreferrer noopener" className="text-[14px] font-semibold text-emerald-400 hover:underline">WhatsApp the shop</a>
        </div>
      </AppShell>
    );

  const total = Number(order.total);
  const awaitingPayment = PAYABLE.includes(order.status);
  const paidOnline = ["PAYMENT_APPROVED", "PROCESSING", "DISPATCHED", "DELIVERED"].includes(order.status);
  const isPickup = order.fulfilment === "PICKUP";
  const waOrder = whatsappLink(`Hello Peaceway, about my order ${order.code}`);
  const waBank = whatsappLink(`Hello Peaceway, please send the bank details for order ${order.code} (₦${total.toLocaleString()})`);

  return (
    <AppShell back={{ fallbackHref: "/orders" }}>
      <div className="mx-auto w-full max-w-2xl space-y-5 pb-28 pt-6">
        {justPlaced && (
          <div className="mx-5 flex gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-4">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden />
            <div className="space-y-1">
              <p className="text-[15px] font-semibold text-emerald-300">Order received. The shop has it now.</p>
              <p className="text-[13px] leading-relaxed text-[#dcdddb]">
                A pharmacist checks it and confirms {shopConfig.replyPromise} ({shopConfig.openingHours}).
                {awaitingPayment ? " To speed it up, pay below and upload your receipt." : ""}
              </p>
              <p className="text-[12px] text-[#b1bdb0]">Keep your order code: <span className="font-semibold text-white">{order.code}</span></p>
            </div>
          </div>
        )}

        {returnedFromPay && (
          <div className="mx-5 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-4 text-[14px]" role="status">
            {paidOnline ? (
              <p className="font-semibold text-emerald-300">Payment confirmed. Thank you. The shop is preparing your order.</p>
            ) : checking ? (
              <p className="text-[#dcdddb]">Confirming your payment with Flutterwave…</p>
            ) : (
              <p className="text-[#dcdddb]">
                We have not seen the payment clear yet. It can take a few minutes; this page and the shop
                update on their own. If you were charged, WhatsApp us your receipt.
              </p>
            )}
          </div>
        )}

        <div className="px-5">
          <p className="mb-1 text-[12px] text-[#b1bdb0]">{order.code}</p>
          <h1 className="font-syne text-[22px] font-bold text-white">{STATUS_LABEL[order.status] ?? order.status}</h1>
          {order.customer_facing_status && <p className="mt-1 text-[13px] text-emerald-300/80">{order.customer_facing_status}</p>}
        </div>

        {awaitingPayment && (
          <section className={card} aria-labelledby="pay-head">
            <h2 id="pay-head" className={head}>Pay ₦{total.toLocaleString()}</h2>

            {order.pay_url && (
              <div className="mb-4">
                <a href={order.pay_url} className={`flex w-full items-center justify-center rounded-xl bg-emerald-500 px-4 py-3.5 text-[15px] font-semibold text-black hover:brightness-105 ${FOCUS}`}>
                  Pay ₦{total.toLocaleString()} online
                </a>
                <p className="mt-2 text-center text-[12px] text-[#b1bdb0]">Card, bank transfer or USSD, by Flutterwave. Or pay by bank transfer below.</p>
              </div>
            )}

            <p className="text-[14px] font-semibold text-white">Bank transfer</p>
            {accounts.length > 0 ? (
              <div className="mt-2 space-y-2">
                {accounts.map((a) => (
                  <div key={a.number} className="rounded-xl border border-white/8 bg-black/20 px-3 py-2.5">
                    <p className="text-[12px] text-[#b1bdb0]">{a.bank}</p>
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-mono text-[17px] font-semibold tracking-wide text-white">{a.number}</p>
                      <button type="button" onClick={() => copy(a.number)} className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/10 px-3 text-[12px] text-[#dcdddb] ${FOCUS}`}>
                        <Copy className="h-3.5 w-3.5" aria-hidden /> {copied === a.number ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="text-[12px] text-[#dcdddb]">{a.name}</p>
                  </div>
                ))}
                <p className="text-[13px] text-[#b1bdb0]">
                  Use <span className="font-semibold text-white">{order.code}</span> as the transfer narration, then upload your receipt.
                </p>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <p className="text-[13px] text-[#dcdddb]">We will send bank details on WhatsApp.</p>
                <a href={waBank} target="_blank" rel="noreferrer noopener" className={`inline-flex items-center gap-2 rounded-xl bg-[#25D366] px-4 py-2.5 text-[14px] font-semibold text-[#06210f] ${FOCUS}`}>
                  <MessageCircle className="h-4 w-4" aria-hidden /> Get bank details on WhatsApp
                </a>
              </div>
            )}

            <div className="mt-4 border-t border-white/8 pt-4">
              <p className="text-[14px] font-semibold text-white">Upload your payment receipt</p>
              <p className="mt-1 text-[12px] text-[#b1bdb0]">A screenshot or PDF of the transfer. It goes straight to the shop.</p>
              <input
                ref={fileRef}
                type="file"
                accept="image/*,application/pdf"
                className="sr-only"
                id="proof-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void sendProof(f);
                  e.target.value = "";
                }}
              />
              <label htmlFor="proof-file" className={`mt-3 inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-white/15 px-4 text-[14px] text-white hover:border-emerald-500/40 ${FOCUS}`}>
                <Upload className="h-4 w-4" aria-hidden /> {proofState === "sending" ? "Uploading…" : "Choose receipt"}
              </label>
              {proofError && <p role="alert" className="mt-2 text-[13px] text-red-400">{proofError}</p>}
            </div>
          </section>
        )}

        {order.status === "PAYMENT_SUBMITTED" && (
          <section className={card} role="status">
            <p className="text-[14px] font-semibold text-white">{proofState === "sent" ? "Receipt sent to the shop." : "Your payment is being checked."}</p>
            <p className="mt-1 text-[13px] text-[#b1bdb0]">Staff confirm it {shopConfig.replyPromise}. You do not need to do anything else.</p>
          </section>
        )}

        {isPickup && (
          <section className={card}>
            <h2 className={head}>Pickup at the shop</h2>
            <p className="text-[14px] font-semibold text-white">{shopConfig.pickupName}</p>
            <p className="text-[13px] text-[#dcdddb]">{shopConfig.pickupAddress}</p>
            <p className="text-[13px] text-[#b1bdb0]">Open {shopConfig.openingHours}</p>
            <a href={shopConfig.mapUrl} target="_blank" rel="noreferrer noopener" className={`mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-400 hover:underline ${FOCUS}`}>
              <MapPin className="h-4 w-4" aria-hidden /> Open in Google Maps
            </a>
            <p className="mt-2 text-[12px] text-[#b1bdb0]">Come once we message you that it is packed. Bring your order code.</p>
          </section>
        )}

        <section className="mx-5 divide-y divide-white/6 rounded-2xl border border-white/8 bg-white/[0.04]">
          {order.items.map((item, i) => (
            <div key={i} className="flex justify-between gap-3 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium text-white">{item.product_name}</p>
                <p className="text-[12px] text-[#b1bdb0]">Qty {item.quantity} × ₦{Number(item.unit_price).toLocaleString()}</p>
              </div>
              <p className="text-[13px] font-semibold text-white">₦{Number(item.line_total).toLocaleString()}</p>
            </div>
          ))}
          <div className="space-y-1.5 px-4 py-3">
            <div className="flex justify-between text-[13px]">
              <span className="text-[#b1bdb0]">{isPickup ? "Pickup" : "Delivery"}</span>
              <span className="text-white">{Number(order.delivery_fee) === 0 ? "Free" : `₦${Number(order.delivery_fee).toLocaleString()}`}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span className="text-white">Total</span>
              <span className="text-base text-emerald-400">₦{total.toLocaleString()}</span>
            </div>
          </div>
        </section>

        <div className="mx-5 flex flex-wrap gap-3">
          <a href={waOrder} target="_blank" rel="noreferrer noopener" className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/10 px-4 text-[13px] text-white hover:border-white/20 ${FOCUS}`}>
            <MessageCircle className="h-4 w-4" aria-hidden /> Questions? WhatsApp us
          </a>
          <Link href={`/track?code=${order.code}`} className={`inline-flex min-h-[44px] items-center rounded-xl border border-white/10 px-4 text-[13px] text-white/70 hover:border-white/20 ${FOCUS}`}>
            Share tracking link
          </Link>
        </div>
      </div>
    </AppShell>
  );
}

export default function OrderByCodePage() {
  return (
    <Suspense fallback={<AppShell><Spinner /></AppShell>}>
      <OrderPageContent />
    </Suspense>
  );
}
