/** Safe in the browser and on the server. */
export const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** "2026-12-11" → "Dec 11, 2026" (no time zone shifts). */
export const day = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

export const sourceLabel = (source: string | null, gateways: string[]) => {
  if (source === "manual") return gateways[0] || "Other";
  const where = source === "pos" ? "In gallery" : source === "web" ? "Online" : source === "shopify_draft_order" ? "Invoice" : source || "Shopify";
  const how = gateways.includes("manual") ? " · cash/check/Zelle" : gateways.includes("paypal") ? " · PayPal" : "";
  return where + how;
};
