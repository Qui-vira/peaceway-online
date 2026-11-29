"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { FALLBACK_ZONES, listZones, type Zone } from "@/lib/api/customers";
import { shopConfig, whatsappLink } from "@/lib/shop-config";

/**
 * Delivery areas and fees, from the same delivery_zones table checkout prices from.
 * The footer "Delivery Areas" link used to point at #s7, which is the Sourcing section.
 */
export default function DeliveryPage(): JSX.Element {
  const [zones, setZones] = useState<Zone[] | null>(null);

  useEffect(() => {
    listZones()
      .then(setZones)
      .catch(() => setZones(FALLBACK_ZONES));
  }, []);

  return (
    <main className="min-h-screen bg-[#0b0c09] px-5 pb-32 pt-10 text-[#dcdddb]">
      <div className="mx-auto max-w-2xl">
        <Link href="/" className="text-[13px] text-emerald-400 hover:underline">← Peaceway Online</Link>
        <h1 className="mt-4 font-syne text-[28px] font-bold text-white">Delivery areas</h1>
        <p className="mt-2 text-[15px] leading-relaxed">
          The fee for your area is added at checkout. Times are estimates from when your order is packed.
        </p>

        <div className="mt-6 divide-y divide-white/8 rounded-2xl border border-white/8 bg-white/[0.04]">
          {zones === null ? (
            <p className="px-4 py-4 text-[14px] text-[#b1bdb0]">Loading areas…</p>
          ) : (
            zones.map((z) => (
              <div key={z.id} className="flex items-center justify-between gap-3 px-4 py-3 text-[14px]">
                <span className="text-white">{z.name}</span>
                <span className="text-right text-[#b1bdb0]">
                  {z.fee !== null ? `₦${z.fee.toLocaleString("en-NG")}` : "Ask us"}
                  {z.eta_minutes ? ` · about ${z.eta_minutes} min` : ""}
                </span>
              </div>
            ))
          )}
        </div>

        <section className="mt-6 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-4">
          <h2 className="text-[15px] font-semibold text-white">Or pick up at the shop, free</h2>
          <p className="mt-1 text-[14px]">{shopConfig.pickupName}, {shopConfig.pickupAddress}</p>
          <p className="text-[13px] text-[#b1bdb0]">Open {shopConfig.openingHours}</p>
          <a href={shopConfig.mapUrl} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex items-center gap-1.5 text-[14px] font-semibold text-emerald-400 hover:underline">
            <MapPin className="h-4 w-4" aria-hidden /> Open in Google Maps
          </a>
        </section>

        <p className="mt-6 text-[14px]">
          Not listed?{" "}
          <a href={whatsappLink("Hello Peaceway, do you deliver to my area?")} target="_blank" rel="noreferrer noopener" className="font-semibold text-emerald-400 hover:underline">
            Ask on WhatsApp
          </a>
          .
        </p>
      </div>
    </main>
  );
}
