"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { getCart, cartTotal, clearCart, type CartItem } from "@/lib/cart";
import { createOrder, getPaymentOptions } from "@/lib/api/orders";
import { isAuthError, isNetworkError, type ApiError } from "@/lib/api";
import { getMe, listZones, type CustomerProfile, type Zone } from "@/lib/api/customers";
import { AppShell } from "@/components/app/app-shell";
import { LoadFailed, Spinner } from "@/components/app/ui";
import { TactileButton } from "@/components/app/tactile-button";
import { feeForArea } from "@/lib/delivery";
import { usePageTitle } from "@/components/app/page-title";
import { readAttribution, rememberOrderToken } from "@/lib/attribution";
import { shopConfig } from "@/lib/shop-config";
import { trackPixel } from "@/components/providers/meta-pixel";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(52,217,138,0.5)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c09]";

type PayMethod = "BANK_TRANSFER" | "FLUTTERWAVE";
type Fulfilment = "DELIVERY" | "PICKUP";

const HEARD_ABOUT = [
  "Instagram",
  "TikTok",
  "X (Twitter)",
  "WhatsApp",
  "Facebook",
  "Telegram",
  "Google search",
  "A friend or family member",
  "Walked past the shop",
  "Other",
];

/**
 * Checkout. No account needed: a guest gives name and phone (email optional) and the order
 * page opens in this browser through a private token. Signed-in customers get their details
 * filled in. Accounts stay optional.
 */
export default function CheckoutPage() {
  usePageTitle("Checkout");
  const router = useRouter();
  const [cart, setCart] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<CustomerProfile | null>(null);
  const [networkFailed, setNetworkFailed] = useState(false);

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [fulfilment, setFulfilment] = useState<Fulfilment>("DELIVERY");
  const [address, setAddress] = useState("");
  const [area, setArea] = useState("");
  const [zones, setZones] = useState<Zone[]>([]);
  const [note, setNote] = useState("");
  const [heardAbout, setHeardAbout] = useState("");
  const [payMethod, setPayMethod] = useState<PayMethod>("BANK_TRANSFER");
  const [onlineAvailable, setOnlineAvailable] = useState(false);

  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const c = getCart();
    if (c.length === 0) {
      router.replace("/shop");
      return;
    }
    setCart(c);
    trackPixel("InitiateCheckout", { currency: "NGN", value: cartTotal(c) });
    void listZones().then(setZones);
    getPaymentOptions()
      .then((o) => setOnlineAvailable(o.online_available))
      .catch(() => setOnlineAvailable(false));
    getMe()
      .then((profile) => {
        setMe(profile);
        setFullName(profile.full_name ?? "");
        setPhone(profile.phone ?? "");
        setEmail(profile.email ?? "");
        if (profile.delivery_area) setArea(profile.delivery_area);
      })
      // Signed out is fine: this is guest checkout. Only a failure to reach the
      // pharmacy at all is shown as an error.
      .catch((e) => {
        if (!isAuthError(e) && isNetworkError(e)) setNetworkFailed(true);
      })
      .finally(() => setLoading(false));
  }, [router]);

  const nameValid = fullName.trim().length > 0;
  const phoneValid = /^\+?[\d\s\-().]{7,20}$/.test(phone.trim());
  const addressValid = fulfilment === "PICKUP" || address.trim().length > 0;
  const areaValid = fulfilment === "PICKUP" || area.trim().length > 0;
  const allValid = nameValid && phoneValid && addressValid && areaValid;

  const firstProblem = !nameValid
    ? "Enter your name."
    : !phoneValid
      ? "Enter a phone number we can call or WhatsApp."
      : !addressValid
        ? "Add a delivery address, or choose pickup at the shop."
        : !areaValid
          ? "Choose your delivery area."
          : "";

  async function handleSubmit() {
    setTouched(true);
    if (!allValid) {
      setError(firstProblem);
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const order = await createOrder({
        items: cart.map((c) => ({ product_id: c.product_id, quantity: c.quantity })),
        fulfilment,
        delivery_address: fulfilment === "DELIVERY" ? address.trim() : undefined,
        // Send the area we priced, so the server charges what the customer saw.
        delivery_area: fulfilment === "DELIVERY" ? area.trim() : undefined,
        delivery_note: note.trim() || undefined,
        payment_method: payMethod,
        full_name: fullName.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        heard_about: heardAbout || undefined,
        attribution: readAttribution() as Record<string, string> | undefined,
      });
      if (order.access_token) rememberOrderToken(order.code, order.access_token);
      trackPixel("AddPaymentInfo", { currency: "NGN", value: Number(order.total) });
      clearCart();
      if (payMethod === "FLUTTERWAVE" && order.pay_url) {
        window.location.href = order.pay_url;
        return;
      }
      router.push(`/order/${order.code}?placed=1`);
    } catch (e: unknown) {
      const apiErr =
        typeof e === "object" && e !== null && "status" in e && "detail" in e ? (e as ApiError) : null;
      const detail = typeof apiErr?.detail === "string" ? apiErr.detail : null;
      setError(detail ?? "We couldn't place your order. Nothing was charged. Please try again.");
      setSubmitting(false);
    }
  }

  if (loading)
    return (
      <AppShell back={{ fallbackHref: "/cart" }}>
        <Spinner />
      </AppShell>
    );

  if (networkFailed)
    return (
      <AppShell back={{ title: "Checkout", fallbackHref: "/cart" }}>
        <div className="px-5 pt-6">
          <LoadFailed
            what="the pharmacy"
            detail="We couldn't reach the pharmacy. Your cart is safe. Try again, or order on WhatsApp."
            onRetry={() => window.location.reload()}
          />
        </div>
      </AppShell>
    );

  const subtotal = cartTotal(cart);
  const deliveryFee = fulfilment === "PICKUP" ? 0 : feeForArea(zones, area);
  const total = subtotal + deliveryFee;
  const inputCls = `w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-base text-white outline-none transition placeholder-[#b1bdb0] focus:border-emerald-500/50 ${FOCUS}`;
  const bad = (ok: boolean) => (touched && !ok ? "border-red-500/50" : "");
  const sectionCls = "space-y-3 rounded-2xl border border-white/8 bg-white/[0.04] px-4 py-4";
  const headCls = "text-[11px] font-semibold uppercase tracking-[0.14em] text-[#b1bdb0]";

  const payOptions: { value: PayMethod; label: string; sub: string }[] = [
    { value: "BANK_TRANSFER", label: "Bank transfer", sub: "Account details show right after you place the order" },
  ];
  if (onlineAvailable) {
    payOptions.push({ value: "FLUTTERWAVE", label: "Pay online (card, transfer, USSD)", sub: "Secure checkout by Flutterwave" });
  }

  return (
    <AppShell back={{ fallbackHref: "/cart" }}>
      <div className="mx-auto w-full max-w-5xl px-5 pb-28 pt-4 md:px-8">
        <h1 className="mb-4 font-syne text-[22px] font-bold text-white">Checkout</h1>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_340px] md:items-start">
          <div className="space-y-5">
            {/* Your details */}
            <section className={sectionCls}>
              <h2 className={headCls}>Your details</h2>
              {!me && (
                <p className="text-[13px] leading-relaxed text-[#b1bdb0]">
                  No account needed. We use your phone number to confirm the order.{" "}
                  <Link href="/start?next=/checkout" className="text-emerald-400 hover:underline">Sign in</Link> if you have an account.
                </p>
              )}
              <div className="space-y-1.5">
                <label htmlFor="co-name" className="block text-[13px] font-medium text-[#dcdddb]">Full name</label>
                <input id="co-name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" className={`${inputCls} ${bad(nameValid)}`} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="co-phone" className="block text-[13px] font-medium text-[#dcdddb]">Phone (call or WhatsApp)</label>
                <input id="co-phone" value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" placeholder="0803 000 0000" className={`${inputCls} ${bad(phoneValid)}`} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="co-email" className="block text-[13px] font-medium text-[#dcdddb]">Email <span className="text-[#b1bdb0]">(optional, for your receipt)</span></label>
                <input id="co-email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" autoComplete="email" className={inputCls} />
              </div>
            </section>

            {/* Delivery or pickup */}
            <section className={sectionCls}>
              <h2 className={headCls}>How you get it</h2>
              <fieldset className="grid gap-3 sm:grid-cols-2">
                <legend className="sr-only">Delivery or pickup</legend>
                {([
                  { value: "DELIVERY", label: "Delivery", sub: "Priced by area" },
                  { value: "PICKUP", label: "Pick up at the shop", sub: "Free" },
                ] as { value: Fulfilment; label: string; sub: string }[]).map((opt) => {
                  const selected = fulfilment === opt.value;
                  return (
                    <label key={opt.value} className={`pw-tile pw-tile-press flex w-full items-start gap-3 p-3.5 text-left ${selected ? "is-active" : ""}`}>
                      <input type="radio" name="fulfilment" value={opt.value} checked={selected} onChange={() => setFulfilment(opt.value)} className="sr-only" />
                      <span aria-hidden className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? "border-emerald-500 bg-emerald-500" : "border-white/30"}`}>
                        {selected && <span className="h-2 w-2 rounded-full bg-black" />}
                      </span>
                      <span>
                        <span className="block text-[14px] font-semibold text-white">{opt.label}</span>
                        <span className="block text-[12px] text-[#b1bdb0]">{opt.sub}</span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>

              {fulfilment === "PICKUP" ? (
                <div className="rounded-xl border border-white/8 bg-black/20 px-4 py-3 text-[13px] leading-relaxed text-[#dcdddb]">
                  <p className="font-semibold text-white">{shopConfig.pickupName}</p>
                  <p>{shopConfig.pickupAddress}</p>
                  <p className="text-[#b1bdb0]">Open {shopConfig.openingHours}</p>
                  <a href={shopConfig.mapUrl} target="_blank" rel="noreferrer noopener" className={`mt-2 inline-flex items-center gap-1.5 font-semibold text-emerald-400 hover:underline ${FOCUS}`}>
                    <MapPin className="h-4 w-4" aria-hidden /> Open in Google Maps
                  </a>
                  <p className="mt-2 text-[#b1bdb0]">We message you when it is packed and ready. Bring your order code.</p>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <label htmlFor="delivery-address" className="block text-[13px] font-medium text-[#dcdddb]">Delivery address</label>
                    <textarea id="delivery-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, area, nearest landmark" rows={2} className={`resize-none ${inputCls} ${bad(addressValid)}`} />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="delivery-area" className="block text-[13px] font-medium text-[#dcdddb]">Delivery area</label>
                    <select id="delivery-area" value={area} onChange={(e) => setArea(e.target.value)} className={`${inputCls} ${bad(areaValid)}`}>
                      <option value="">Select your area…</option>
                      {zones.map((z) => (
                        <option key={z.id} value={z.name}>
                          {z.name}
                          {z.fee !== null ? ` · ₦${z.fee.toLocaleString("en-NG")}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the pharmacy (optional)" aria-label="Note for the pharmacy" className={inputCls} />
            </section>

            {/* Payment */}
            <section className={sectionCls}>
              <h2 className={headCls}>Payment</h2>
              <fieldset className="space-y-3">
                <legend className="sr-only">Payment method</legend>
                {payOptions.map((opt) => {
                  const selected = payMethod === opt.value;
                  return (
                    <label key={opt.value} className={`pw-tile pw-tile-press flex w-full items-start gap-3 p-3.5 text-left ${selected ? "is-active" : ""}`}>
                      <input type="radio" name="payment-method" value={opt.value} checked={selected} onChange={() => setPayMethod(opt.value)} className="sr-only" />
                      <span aria-hidden className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? "border-emerald-500 bg-emerald-500" : "border-white/30"}`}>
                        {selected && <span className="h-2 w-2 rounded-full bg-black" />}
                      </span>
                      <span>
                        <span className="block text-[14px] font-semibold text-white">{opt.label}</span>
                        <span className="block text-[12px] text-[#b1bdb0]">{opt.sub}</span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            </section>

            {/* Attribution */}
            <section className={sectionCls}>
              <label htmlFor="co-heard" className={`${headCls} block`}>Where did you hear about us?</label>
              <select id="co-heard" value={heardAbout} onChange={(e) => setHeardAbout(e.target.value)} className={inputCls}>
                <option value="">Choose one (optional)</option>
                {HEARD_ABOUT.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </section>
          </div>

          {/* Summary */}
          <div className="space-y-4 md:sticky md:top-24">
            <section className="space-y-2.5 rounded-2xl border border-white/8 bg-white/[0.04] px-4 py-4">
              <h2 className={`mb-1 ${headCls}`}>Order Summary</h2>
              {cart.map((item) => (
                <div key={item.product_id} className="flex justify-between gap-2 text-[13px]">
                  <span className="truncate text-[#b1bdb0]">{item.product_name} × {item.quantity}</span>
                  <span className="shrink-0 text-white">₦{(item.selling_price * item.quantity).toLocaleString()}</span>
                </div>
              ))}
              <div className="mt-1 h-px bg-white/8" />
              <div className="flex justify-between text-[13px]">
                <span className="text-[#b1bdb0]">{fulfilment === "PICKUP" ? "Pickup at the shop" : `Delivery${area ? ` · ${area}` : ""}`}</span>
                <span className="text-white">{deliveryFee === 0 ? "Free" : `₦${deliveryFee.toLocaleString()}`}</span>
              </div>
              {fulfilment === "DELIVERY" && !areaValid && (
                <p className="text-[11px] leading-relaxed text-[#b1bdb0]">Estimated at our furthest area until you choose yours.</p>
              )}
              <div className="flex justify-between font-semibold">
                <span className="text-white">Total</span>
                <span className="text-base text-emerald-400">₦{total.toLocaleString()}</span>
              </div>
            </section>

            <section aria-label="What happens next" className="space-y-2 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-3.5">
              <p className="text-[14px] font-semibold text-white">Checked by a registered pharmacist</p>
              <p className="text-[13px] leading-relaxed text-[#b1bdb0]">
                The shop gets your order instantly and confirms it {shopConfig.replyPromise}. If anything is
                unavailable, a pharmacist calls you first.
              </p>
              {payMethod === "BANK_TRANSFER" ? (
                <p className="text-[13px] leading-relaxed text-[#b1bdb0]">Nothing is charged now. You see our account details on the next screen.</p>
              ) : (
                <p className="text-[13px] leading-relaxed text-[#b1bdb0]">Next you pay securely with Flutterwave. Your order updates as soon as the payment clears.</p>
              )}
            </section>

            {error && (
              <p role="alert" className="rounded-xl border border-red-500/25 bg-red-500/[0.08] px-4 py-3 text-[13px] text-red-400">{error}</p>
            )}

            <TactileButton disabled={submitting} aria-disabled={submitting} onClick={handleSubmit} className="w-full disabled:cursor-not-allowed">
              {submitting
                ? "Placing order…"
                : payMethod === "FLUTTERWAVE"
                  ? `Place order and pay · ₦${total.toLocaleString()}`
                  : `Place Order · ₦${total.toLocaleString()}`}
            </TactileButton>
            {!submitting && touched && !allValid && (
              <p className="text-center text-[13px] text-[#b1bdb0]">{firstProblem}</p>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
