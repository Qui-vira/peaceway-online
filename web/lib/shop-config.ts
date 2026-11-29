/**
 * THE ONE PLACE to change the pharmacy's phone numbers, WhatsApp, opening hours and pickup
 * address. Every call button, WhatsApp button, checkout pickup option, order page and legal
 * page reads from here.
 *
 * Numbers: the shop numbers used in Peaceway's own film (owner, 29 Nov 2026).
 * Bank account details are NOT here: they come from the backend's BANK_ACCOUNTS setting,
 * the same list the Telegram bot already shows customers (see /api/v1/payment-options).
 */

export type ShopPhone = {
  /** As printed on screen. */
  display: string;
  /** International format, digits only, for tel: and wa.me links. */
  e164: string;
};

export const shopConfig = {
  /** Call and WhatsApp. */
  primaryPhone: { display: "0808 367 5123", e164: "2348083675123" } as ShopPhone,
  /** Second call line. */
  secondaryPhone: { display: "0802 859 2317", e164: "2348028592317" } as ShopPhone,

  /** WhatsApp chats open with this message already typed. */
  whatsappMessage: "Hello Peaceway, I want to order",

  /**
   * Opening hours, confirmed by the owner 29 Nov 2026 (phones, bank accounts and the
   * Flutterwave route confirmed the same day).
   */
  openingHours: "Mon to Sat, 8 am to 9 pm",

  /**
   * How fast the shop answers, shown after every order and form. Keep it honest: change it
   * if the shop cannot meet it.
   */
  replyPromise: "within 30 minutes during opening hours",

  /** Pickup at the shop. */
  pickupName: "Peaceway Pharmacy",
  pickupAddress: "Igando/Agodo Ikotun, Lagos",
  /** Google Maps search for the shop. Replace with the shop's own Maps share link when you have it. */
  mapUrl: "https://www.google.com/maps/search/?api=1&query=Peaceway+Pharmacy+Igando+Agodo+Ikotun+Lagos",
} as const;

export function telLink(phone: ShopPhone): string {
  return `tel:+${phone.e164}`;
}

/** wa.me link to the shop WhatsApp, with an optional message (defaults to the order greeting). */
export function whatsappLink(message: string = shopConfig.whatsappMessage): string {
  return `https://wa.me/${shopConfig.primaryPhone.e164}?text=${encodeURIComponent(message)}`;
}
