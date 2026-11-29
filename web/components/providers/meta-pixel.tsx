/**
 * Meta (Facebook) pixel. Renders NOTHING unless the META_PIXEL_ID env var is set on Vercel
 * (read at build time, so redeploy after setting it). Digits only, so the ID can never inject
 * script. Tracks PageView; checkout and order pages add their own events through window.fbq.
 */
export function MetaPixel(): JSX.Element | null {
  const id = (process.env.META_PIXEL_ID || "").trim();
  if (!/^\d{5,20}$/.test(id)) return null;
  const code =
    "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?" +
    "n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;" +
    "n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;" +
    "t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window," +
    "document,'script','https://connect.facebook.net/en_US/fbevents.js');" +
    `fbq('init','${id}');fbq('track','PageView');`;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: code }} />
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img height="1" width="1" style={{ display: "none" }} alt="" src={`https://www.facebook.com/tr?id=${id}&ev=PageView&noscript=1`} />
      </noscript>
    </>
  );
}

/** Fire a pixel event if the pixel is loaded. Safe to call anywhere. */
export function trackPixel(event: string, params?: Record<string, unknown>): void {
  try {
    const w = window as unknown as { fbq?: (...a: unknown[]) => void };
    w.fbq?.("track", event, params);
  } catch {
    // ignore
  }
}
