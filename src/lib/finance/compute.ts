/**
 * What each sale line is worth to its artist, following the Partnership Agreement and
 * Anai's rules (Dec 11, 2026). Pure, so the pages and the CSV export agree.
 *
 * - Volumes, ARRAE Finds, merch: the artist gets 55% of what the buyer paid after
 *   discounts, before tax. Due 30 days after the sale (paid by Zelle).
 * - Custom-work deposits: the artist gets 50% of the deposit, due right away.
 * - Takeovers: the artist paid ARRAE a flat fee (and a refundable deposit). Their sales are
 *   all theirs until the fee is earned back; after that ARRAE keeps the commission (10%).
 * - A share % or a fixed amount set by hand on a line wins over all of the above.
 * - Once paid, a line keeps the amount it was paid at.
 */

export const DEFAULT_SHARE = 55;
export const DEPOSIT_SHARE = 50;
export const DUE_DAYS = 30;
/** Days after a takeover closes that its sales still count as takeover sales. */
const TAKEOVER_GRACE_DAYS = 14;

export type LineIn = {
  id: string;
  orderDate: Date;
  cancelled: boolean;
  kind: string;
  artistId: string | null;
  workId: string | null;
  quantity: number;
  currentQuantity: number;
  netPrice: number;
  sharePct: number | null;
  amountOverride: number | null;
  paidAmount: number | null;
  payoutId: string | null;
};

export type Takeover = {
  showId: string;
  showName: string;
  opensOn: string | null;
  closesOn: string | null;
  workIds: Set<string>;
  artistIds: Set<string>;
  /** null when the fee hasn't been entered yet */
  fee: number | null;
  commissionPct: number;
};

export type LineOut = {
  /** What the buyer paid for what's still sold (after refunds), before tax. */
  net: number;
  artistAmount: number;
  rule: string;
  dueOn: string;
  takeoverShowId: string | null;
  status: "paid" | "due" | "upcoming" | "none" | "unmatched";
};

export const cents = (n: number) => Math.round(n * 100) / 100;
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
/** Sale dates are counted in the gallery's time zone (Miami). */
export const localDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);

function takeoverFor(line: LineIn, takeovers: Takeover[]): Takeover | null {
  const day = localDay(line.orderDate);
  for (const t of takeovers) {
    const byWork = !!line.workId && t.workIds.has(line.workId);
    // Matching by artist alone (custom sales with no work) needs the show's dates, or every
    // later Volume sale by a takeover artist would count as a takeover sale.
    const byArtist = !!line.artistId && t.artistIds.has(line.artistId) && !!t.opensOn && !!t.closesOn;
    if (!byWork && !byArtist) continue;
    if (t.opensOn && day < t.opensOn) continue;
    if (t.closesOn && day > ymd(addDays(new Date(`${t.closesOn}T12:00:00Z`), TAKEOVER_GRACE_DAYS))) continue;
    return t;
  }
  return null;
}

export function computeLines(lines: LineIn[], takeovers: Takeover[], today = localDay(new Date())): Map<string, LineOut> {
  const out = new Map<string, LineOut>();
  const byShow = new Map<string, LineIn[]>();

  for (const l of lines) {
    const net = l.cancelled || l.quantity <= 0 ? 0 : cents((l.netPrice * l.currentQuantity) / l.quantity);
    const saleDay = localDay(l.orderDate);
    let dueOn = ymd(addDays(new Date(`${saleDay}T12:00:00Z`), DUE_DAYS));
    let artistAmount = 0;
    let rule = "";
    let takeoverShowId: string | null = null;

    if (l.kind === "arrae") rule = "ARRAE's own";
    else if (l.kind === "ignore") rule = "Not a sale";
    else if (!l.artistId) rule = "Needs an artist";
    else if (l.kind === "deposit") {
      const pct = l.sharePct ?? DEPOSIT_SHARE;
      artistAmount = cents((net * pct) / 100);
      rule = `${pct}% of deposit`;
      dueOn = saleDay;
    } else {
      const t = takeoverFor(l, takeovers);
      if (t && l.sharePct == null) {
        takeoverShowId = t.showId;
        rule = `Takeover: ${t.showName}`;
        byShow.set(t.showId, [...(byShow.get(t.showId) ?? []), l]);
      } else {
        const pct = l.sharePct ?? DEFAULT_SHARE;
        artistAmount = cents((net * pct) / 100);
        rule = `${pct}%`;
      }
    }
    out.set(l.id, { net, artistAmount, rule, dueOn, takeoverShowId, status: "none" });
  }

  // Takeovers: in sale order, the first sales earn back the fee (all to the artist), then ARRAE keeps its commission.
  for (const [showId, ls] of byShow) {
    const t = takeovers.find((x) => x.showId === showId)!;
    const fee = t.fee ?? 0;
    let soFar = 0;
    for (const l of [...ls].sort((a, b) => a.orderDate.getTime() - b.orderDate.getTime())) {
      const o = out.get(l.id)!;
      const beforeFee = Math.max(0, Math.min(o.net, fee - soFar));
      soFar += o.net;
      o.artistAmount = cents(beforeFee + (o.net - beforeFee) * (1 - t.commissionPct / 100));
      o.rule = t.fee == null ? `Takeover: ${t.showName} (fee not entered yet)` : beforeFee >= o.net ? `Takeover fee being earned back` : `Takeover: ${100 - t.commissionPct}% after fee`;
    }
  }

  for (const l of lines) {
    const o = out.get(l.id)!;
    if (l.amountOverride != null && l.kind !== "arrae" && l.kind !== "ignore") {
      o.artistAmount = cents(l.amountOverride);
      o.rule = "Set by hand";
    }
    if (l.payoutId) {
      o.artistAmount = l.paidAmount ?? o.artistAmount;
      o.status = "paid";
    } else if (l.kind === "arrae" || l.kind === "ignore") o.status = "none";
    else if (!l.artistId) o.status = "unmatched";
    else if (o.artistAmount === 0) o.status = "none";
    else o.status = o.dueOn <= today ? "due" : "upcoming";
  }
  return out;
}

/** Earned back so far for one takeover, for its summary card. */
export function takeoverSummary(t: Takeover, lines: LineIn[], computed: Map<string, LineOut>) {
  let sales = 0;
  let toArtists = 0;
  for (const l of lines) {
    const o = computed.get(l.id);
    if (o?.takeoverShowId !== t.showId) continue;
    sales += o.net;
    toArtists += o.artistAmount;
  }
  const fee = t.fee ?? 0;
  return { sales: cents(sales), toArtists: cents(toArtists), arrae: cents(sales - toArtists), feeLeft: cents(Math.max(0, fee - sales)) };
}
