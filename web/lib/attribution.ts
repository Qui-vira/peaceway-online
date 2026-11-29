/**
 * Campaign attribution: the UTM tags a visitor arrived with, kept until they order.
 *
 * First touch wins (a later visit without tags never overwrites it), and a later visit WITH
 * tags replaces it, so the newest campaign gets the credit. Stored in localStorage only;
 * sent with the order and saved on it (orders.attribution).
 */
const KEY = "pw_attribution";
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;

export type Attribution = Partial<Record<(typeof UTM)[number] | "landing_path" | "referrer" | "first_seen", string>>;

export function captureAttribution(): void {
  try {
    const params = new URLSearchParams(window.location.search);
    const tags: Attribution = {};
    for (const k of UTM) {
      const v = params.get(k);
      if (v) tags[k] = v.slice(0, 200);
    }
    const hasTags = Object.keys(tags).length > 0;
    if (!hasTags && window.localStorage.getItem(KEY)) return;
    let referrer = "";
    try {
      referrer = document.referrer ? new URL(document.referrer).hostname : "";
    } catch {
      referrer = "";
    }
    if (referrer === window.location.hostname) referrer = "";
    if (!hasTags && !referrer) return;
    const value: Attribution = {
      ...tags,
      landing_path: window.location.pathname.slice(0, 200),
      first_seen: new Date().toISOString(),
    };
    if (referrer) value.referrer = referrer;
    window.localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Private mode or blocked storage: attribution is a nicety, never a blocker.
  }
}

export function readAttribution(): Attribution | undefined {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Attribution) : undefined;
  } catch {
    return undefined;
  }
}

/** Order access tokens for orders placed in this browser (guest or signed in). */
const ORDERS_KEY = "pw_order_tokens";

export function rememberOrderToken(code: string, token: string): void {
  try {
    const all = JSON.parse(window.localStorage.getItem(ORDERS_KEY) || "{}") as Record<string, string>;
    all[code] = token;
    window.localStorage.setItem(ORDERS_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}

export function orderToken(code: string): string | undefined {
  try {
    const all = JSON.parse(window.localStorage.getItem(ORDERS_KEY) || "{}") as Record<string, string>;
    return all[code];
  } catch {
    return undefined;
  }
}
