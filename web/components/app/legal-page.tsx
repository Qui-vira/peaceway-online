import Link from "next/link";
import type { ReactNode } from "react";

export type LegalSection = { heading: string; body: ReactNode };

/** Plain reading layout for the privacy, terms, refund and delivery pages. */
export function LegalPage({
  title,
  updated,
  intro,
  sections,
}: {
  title: string;
  updated: string;
  intro: ReactNode;
  sections: LegalSection[];
}): JSX.Element {
  return (
    <main className="min-h-screen bg-[#0b0c09] px-5 pb-32 pt-10 text-[#dcdddb]">
      <article className="mx-auto max-w-2xl">
        <Link href="/" className="text-[13px] text-emerald-400 hover:underline">
          ← Peaceway Online
        </Link>
        <h1 className="mt-4 font-syne text-[28px] font-bold leading-tight text-white">{title}</h1>
        <p className="mt-1 text-[12px] text-[#b1bdb0]">Last updated {updated}</p>
        <div className="mt-5 text-[15px] leading-relaxed">{intro}</div>
        {sections.map((s) => (
          <section key={s.heading} className="mt-8">
            <h2 className="font-syne text-[18px] font-bold text-white">{s.heading}</h2>
            <div className="mt-2 space-y-3 text-[15px] leading-relaxed [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5">{s.body}</div>
          </section>
        ))}
        <nav className="mt-12 flex flex-wrap gap-4 border-t border-white/10 pt-6 text-[13px]">
          <Link href="/privacy" className="text-emerald-400 hover:underline">Privacy</Link>
          <Link href="/terms" className="text-emerald-400 hover:underline">Terms</Link>
          <Link href="/refund" className="text-emerald-400 hover:underline">Refunds and delivery</Link>
          <Link href="/delivery" className="text-emerald-400 hover:underline">Delivery areas</Link>
        </nav>
      </article>
    </main>
  );
}
