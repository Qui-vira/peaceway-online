// DRAFT for the pharmacy to approve (written 29 Nov 2026). Not reviewed by a lawyer.
// Plain terms for a Nigerian pharmacy taking orders online. Makes no licence claim.
import type { Metadata } from "next";
import { LegalPage } from "@/components/app/legal-page";
import { compliance, siteConfig } from "@/lib/constants";
import { shopConfig } from "@/lib/shop-config";

export const metadata: Metadata = {
  title: "Terms and Conditions | Peaceway Online",
  description: "How ordering from Peaceway Online works: prices, prescriptions, payment and your responsibilities.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage(): JSX.Element {
  return (
    <LegalPage
      title="Terms and Conditions"
      updated="29 November 2026"
      intro={
        <p>
          These terms cover orders placed on peacewayonline.com, on WhatsApp and on our Telegram bot. Peaceway
          Online is run by Peaceway Pharmacy, {shopConfig.pickupAddress}. By placing an order you agree to them.
        </p>
      }
      sections={[
        {
          heading: "Orders",
          body: (
            <>
              <p>
                An order is a request until the pharmacy confirms it. A pharmacist checks every order before it is
                dispensed. We may call you to confirm details, suggest an alternative, or decline an order when it
                would not be safe or legal to supply.
              </p>
              <p>If an item is unavailable, we contact you before changing anything. You can accept a change or cancel.</p>
            </>
          ),
        },
        {
          heading: "Prescription medicines",
          body: <p>{compliance.prescriptionDeclaration} We may ask for the original prescription on delivery or pickup.</p>,
        },
        {
          heading: "Prices and payment",
          body: (
            <ul>
              <li>Prices are in Naira and shown before you order. Delivery is priced by area and shown at checkout; pickup is free.</li>
              <li>You can pay by bank transfer to the account shown on your order page, or online through Flutterwave where offered.</li>
              <li>An order is prepared once payment is confirmed. Bank transfers are confirmed by our staff after we see the money.</li>
              <li>Prices can change. The price on your order when you placed it is the price you pay.</li>
            </ul>
          ),
        },
        {
          heading: "Delivery and pickup",
          body: (
            <p>
              Delivery times are estimates. Someone must be available at the address to receive the order. For
              pickup, come during opening hours ({shopConfig.openingHours}) with your order code once we tell you it is ready.
            </p>
          ),
        },
        {
          heading: "Health advice",
          body: (
            <p>
              Our pharmacists answer questions about medicines. This is not a diagnosis. For an emergency or
              serious symptoms, go to a hospital or see a doctor in person.
            </p>
          ),
        },
        {
          heading: "Refunds",
          body: (
            <p>
              See our <a href="/refund" className="text-emerald-400 underline">refund and delivery policy</a>.
            </p>
          ),
        },
        {
          heading: "Contact",
          body: (
            <p>
              WhatsApp or call {shopConfig.primaryPhone.display}, call {shopConfig.secondaryPhone.display}, or email {siteConfig.email}.
            </p>
          ),
        },
      ]}
    />
  );
}
