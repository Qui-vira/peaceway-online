// DRAFT for the pharmacy to approve (written 29 Nov 2026). Not reviewed by a lawyer.
// Plain-language summary of what the site and bot actually store, aimed at the Nigeria Data
// Protection Act 2023. Change it here when the pharmacy approves or edits it.
import type { Metadata } from "next";
import { LegalPage } from "@/components/app/legal-page";
import { siteConfig } from "@/lib/constants";
import { shopConfig } from "@/lib/shop-config";

export const metadata: Metadata = {
  title: "Privacy Policy | Peaceway Online",
  description: "What Peaceway Online collects when you order, why, and how to have it changed or deleted.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage(): JSX.Element {
  return (
    <LegalPage
      title="Privacy Policy"
      updated="29 November 2026"
      intro={
        <p>
          Peaceway Online is the online service of Peaceway Pharmacy ({shopConfig.pickupAddress}). This page
          explains what we collect when you use the website or our Telegram bot, why we need it, and what you
          can ask us to do with it.
        </p>
      }
      sections={[
        {
          heading: "What we collect",
          body: (
            <ul>
              <li>Your name, phone number and, if you give it, your email address.</li>
              <li>Your delivery address and area, or that you chose pickup at the shop.</li>
              <li>What you ordered, the price, and how you paid (bank transfer receipt or online payment reference).</li>
              <li>Prescriptions and questions you send to our pharmacists, and their replies.</li>
              <li>How you found us: the answer you pick at checkout and any campaign tags in the link you clicked.</li>
              <li>If you use Telegram, your Telegram account ID so the bot can reply to you.</li>
            </ul>
          ),
        },
        {
          heading: "Why we use it",
          body: (
            <ul>
              <li>To check, prepare and deliver your order, and to call or message you about it.</li>
              <li>So a pharmacist can review prescriptions and answer your questions safely.</li>
              <li>To keep the records a pharmacy must keep.</li>
              <li>To understand which posts and adverts bring customers, in totals, not to sell your details.</li>
            </ul>
          ),
        },
        {
          heading: "Who sees it",
          body: (
            <>
              <p>
                Only Peaceway staff who need it for their job. A rider sees your name, phone and address for the
                delivery. Online card payments are handled by Flutterwave, which receives the details needed to take
                the payment. We do not sell your information.
              </p>
              <p>
                If our Meta (Facebook) advertising pixel is switched on, Meta receives page visits and checkout
                events from your browser. It does not receive your prescription or health questions.
              </p>
            </>
          ),
        },
        {
          heading: "Health information",
          body: (
            <p>
              Prescriptions and pharmacist questions are health information. Only our pharmacists can open them in
              our system, and we keep them only as long as pharmacy record rules require.
            </p>
          ),
        },
        {
          heading: "Your choices",
          body: (
            <p>
              You can ask to see, correct or delete your details at any time. Message us on WhatsApp (
              {shopConfig.primaryPhone.display}) or email {siteConfig.email}. Some order and prescription records
              must be kept by law; we tell you if that applies.
            </p>
          ),
        },
      ]}
    />
  );
}
