/**
 * Finds the artist behind a Shopify sale line. Pure: no database, so it can be tested and
 * reused by the sync and the Sales page.
 */

export type MatchArtist = { id: string; name: string };
export type MatchResult = {
  artistId: string | null;
  workId: string | null;
  kind: "sale" | "deposit" | "arrae" | "ignore";
  matchedBy: "product" | "vendor" | "rule" | null;
};

export const norm = (t: string | null | undefined) =>
  (t ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const titleKey = (title: string) => `title:${norm(title)}`;
export const vendorKey = (vendor: string) => `vendor:${norm(vendor)}`;

const ARRAE_VENDORS = new Set(["arrae gallery", "arrae"]);

export type MatchContext = {
  artists: MatchArtist[];
  /** Shopify product gid → the portal work (and its artist). */
  products: Map<string, { workId: string; artistId: string | null }>;
  /** Remembered choices: "title:…" / "vendor:…" → artist or kind. */
  rules: Map<string, { artistId: string | null; kind: string }>;
};

/** Artist whose name the vendor names ("James Hilton @ 22nd of Never" → James Hilton). */
export function artistForVendor(vendor: string, artists: MatchArtist[]): string | null {
  const v = norm(vendor);
  if (!v) return null;
  const exact = artists.filter((a) => norm(a.name) === v);
  if (exact.length === 1) return exact[0].id;
  const inside = artists.filter((a) => {
    const n = norm(a.name);
    return n.length >= 5 && (` ${v} `.includes(` ${n} `) || ` ${n} `.includes(` ${v} `));
  });
  return inside.length === 1 ? inside[0].id : null;
}

/**
 * A best guess from the line's words, for custom POS sales ("Anne cullum cobalt",
 * "Ernie R. Plane T Shirt"). Only a suggestion: a person confirms it.
 */
export function suggestArtist(title: string, artists: MatchArtist[]): string | null {
  const t = ` ${norm(title)} `;
  const scored: { id: string; score: number }[] = [];
  const firstCounts = new Map<string, number>();
  for (const a of artists) {
    const first = norm(a.name).split(" ")[0];
    if (first) firstCounts.set(first, (firstCounts.get(first) ?? 0) + 1);
  }
  for (const a of artists) {
    const parts = norm(a.name).split(" ").filter(Boolean);
    if (!parts.length) continue;
    const full = parts.join(" ");
    const first = parts[0];
    const last = parts.length > 1 ? parts[parts.length - 1] : "";
    let score = 0;
    if (full.length >= 5 && t.includes(` ${full} `)) score = 10;
    else {
      if (last.length >= 4 && t.includes(` ${last} `)) score += 4;
      if (first.length >= 3 && t.includes(` ${first} `)) {
        score += firstCounts.get(first) === 1 ? 3 : 1;
        // "Ernie R." → first name plus the last name's initial
        if (last && t.includes(` ${first} ${last[0]} `)) score += 2;
      }
    }
    if (score >= 3) scored.push({ id: a.id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  if (scored.length > 1 && scored[1].score === scored[0].score) return null;
  return scored[0].id;
}

export function autoMatch(line: { title: string; vendor: string | null; productId: string | null }, ctx: MatchContext): MatchResult {
  const none: MatchResult = { artistId: null, workId: null, kind: "sale", matchedBy: null };
  const t = norm(line.title);
  const product = line.productId ? ctx.products.get(line.productId) : undefined;

  const rule = ctx.rules.get(titleKey(line.title)) ?? (line.vendor ? ctx.rules.get(vendorKey(line.vendor)) : undefined);
  if (rule) return { artistId: rule.artistId, workId: product?.workId ?? null, kind: (rule.kind as MatchResult["kind"]) || "sale", matchedBy: "rule" };

  if (/^(shipping|delivery|shipping fee|tip|gratuity)$/.test(t)) return { ...none, kind: "ignore" };
  const deposit = /\bdeposit\b/.test(t);

  if (product?.artistId) return { artistId: product.artistId, workId: product.workId, kind: deposit ? "deposit" : "sale", matchedBy: "product" };
  if (line.vendor && ARRAE_VENDORS.has(norm(line.vendor))) return { ...none, kind: "arrae", matchedBy: "vendor" };
  if (line.vendor) {
    const id = artistForVendor(line.vendor, ctx.artists);
    if (id) return { artistId: id, workId: product?.workId ?? null, kind: deposit ? "deposit" : "sale", matchedBy: "vendor" };
  }
  return { ...none, workId: product?.workId ?? null, kind: deposit ? "deposit" : "sale" };
}
