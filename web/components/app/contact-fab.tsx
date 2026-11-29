import { MessageCircle, Phone } from "lucide-react";
import { shopConfig, telLink, whatsappLink } from "@/lib/shop-config";

/**
 * Floating WhatsApp and Call buttons, on every page (mounted in the root layout).
 * Plain links: they work without JavaScript. On phones they sit above the app's bottom nav.
 */
export function ContactFab(): JSX.Element {
  return (
    <div
      className="pw-contact-fab fixed right-4 z-[60] flex flex-col items-end gap-3"
      style={{ bottom: "calc(88px + env(safe-area-inset-bottom))" }}
    >
      <a
        href={telLink(shopConfig.primaryPhone)}
        aria-label={`Call Peaceway Pharmacy on ${shopConfig.primaryPhone.display}`}
        className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-[#14170f] text-white shadow-[0_6px_20px_rgba(0,0,0,0.45)] transition hover:bg-[#1c2016] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(52,217,138,0.5)]"
      >
        <Phone className="h-5 w-5" strokeWidth={2} aria-hidden />
      </a>
      <a
        href={whatsappLink()}
        target="_blank"
        rel="noreferrer noopener"
        aria-label="Chat with Peaceway Pharmacy on WhatsApp"
        className="flex h-14 items-center gap-2 rounded-full bg-[#25D366] px-4 text-[15px] font-semibold text-[#06210f] shadow-[0_6px_20px_rgba(0,0,0,0.45)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-white/70"
      >
        <MessageCircle className="h-5 w-5" strokeWidth={2.2} aria-hidden />
        <span>WhatsApp</span>
      </a>
    </div>
  );
}
