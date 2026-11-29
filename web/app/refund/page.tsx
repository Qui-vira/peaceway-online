// DRAFT for the pharmacy to approve (written 29 Nov 2026). Not reviewed by a lawyer.
// Medicines cannot be resold once they leave the pharmacy, so returns are limited to the
// cases below. The pharmacy should confirm the time limits before this is relied on.
import type { Metadata } from "next";
import { LegalPage } from "@/components/app/legal-page";
import { siteConfig } from "@/lib/constants";
import { shopConfig } from "@/lib/shop-config";

export const metadata: Metadata = {
  title: "Refund and Delivery Policy | Peaceway Online",
  description: "When Peaceway Online refunds an order, how fast, and how delivery and pickup work.",
  alternates: { canonical: "/refund" },
};

export default function RefundPage(): JSX.Element {
  return (
    <LegalPage
      title="Refund and Delivery Policy"
      updated="29 November 2026"
      intro={
        <p>
          For safety, medicine cannot be returned to stock once it has left the pharmacy. So we check every order
          carefully before it goes out, and we put things right when the mistake is ours.
        </p>
      }
      sections={[
        {
          heading: "When you get a full refund",
          body: (
            <ul>
              <li>We cannot supply an item you paid for.</li>
              <li>We cancel the order, for any reason.</li>
              <li>We send the wrong item, a damaged item, or an item past or close to its expiry date.</li>
              <li>You paid twice or paid more than the order total.</li>
            </ul>
          ),
        },
        {
          heading: "When we cannot refund",
          body: (
            <ul>
              <li>Medicine that was delivered or collected as ordered and is no longer sealed.</li>
              <li>Prescription medicine dispensed against your prescription, unless we made an error.</li>
              <li>A change of mind after the order has been dispensed.</li>
            </ul>
          ),
        },
        {
          heading: "How to ask",
          body: (
            <p>
              Message us within 48 hours of delivery or pickup on WhatsApp ({shopConfig.primaryPhone.display}) or email{" "}
              {siteConfig.email}, with your order code and a photo of the item. Refunds go back to the account or card
              you paid from, normally within 5 working days of our approval.
            </p>
          ),
        },
        {
          heading: "Cancelling",
          body: <p>You can cancel free of charge before your order is dispensed. Message us with your order code.</p>,
        },
        {
          heading: "Delivery",
          body: (
            <p>
              We deliver in the areas listed on our <a href="/delivery" className="text-emerald-400 underline">delivery areas</a>{" "}
              page. The fee for your area is shown at checkout and added to your order. Times are estimates from when
              the order is packed. If a delivery fails because no one was available, we contact you to rearrange; a
              second delivery may cost the fee again.
            </p>
          ),
        },
        {
          heading: "Pickup",
          body: (
            <p>
              Pickup at {shopConfig.pickupName}, {shopConfig.pickupAddress}, is free. Come during opening hours (
              {shopConfig.openingHours}) once we tell you the order is ready, and bring your order code.
            </p>
          ),
        },
      ]}
    />
  );
}
