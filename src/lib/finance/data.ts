import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { cents, computeLines, localDay, type LineIn, type LineOut, type Takeover } from "./compute";
import { suggestArtist } from "./match";

export type SaleRow = LineIn & {
  orderId: string;
  orderName: string;
  source: string | null;
  gateways: string[];
  title: string;
  vendor: string | null;
  listPrice: number | null;
  matchedBy: string | null;
  note: string | null;
  artistName: string | null;
  workTitle: string | null;
  suggestedArtistId: string | null;
  out: LineOut;
};

export type OwedItem = {
  /** "line:<id>" or "adj:<id>" */
  key: string;
  date: string;
  dueOn: string;
  label: string;
  amount: number;
  due: boolean;
};

export type ArtistBalance = {
  artistId: string;
  name: string;
  dueNow: number;
  later: number;
  nextDue: string | null;
  items: OwedItem[];
};

export type PayoutRow = {
  id: string;
  artistId: string;
  artistName: string;
  amount: number;
  paidOn: string;
  method: string;
  reference: string | null;
  note: string | null;
  voidedAt: Date | null;
};

const num = (v: string | null) => (v == null ? null : Number(v));

export async function loadTakeovers(): Promise<Takeover[]> {
  const shows = await db.select().from(s.shows).where(eq(s.shows.type, "Takeover"));
  if (!shows.length) return [];
  const ids = shows.map((x) => x.id);
  const terms = await db.select().from(s.finTakeoverTerms).where(inArray(s.finTakeoverTerms.showId, ids));
  const sw = await db
    .select({ showId: s.showWorks.showId, workId: s.showWorks.workId, artistId: s.works.artistId })
    .from(s.showWorks)
    .innerJoin(s.works, eq(s.works.id, s.showWorks.workId))
    .where(and(inArray(s.showWorks.showId, ids), eq(s.showWorks.status, "Selected")));
  return shows.map((sh) => {
    const t = terms.find((x) => x.showId === sh.id);
    const mine = sw.filter((x) => x.showId === sh.id);
    return {
      showId: sh.id,
      showName: sh.name,
      opensOn: sh.opensOn,
      closesOn: sh.closesOn,
      workIds: new Set(mine.map((x) => x.workId)),
      artistIds: new Set(mine.map((x) => x.artistId).filter((x): x is string => !!x)),
      fee: t ? Number(t.fee) : null,
      commissionPct: t ? Number(t.commissionPct) : 10,
    };
  });
}

/** Every stored sale line with its artist amount and status, newest first. */
export async function loadSales(): Promise<{ rows: SaleRow[]; takeovers: Takeover[]; artists: { id: string; name: string }[] }> {
  const rows = await db
    .select({ line: s.finLines, order: s.finOrders })
    .from(s.finLines)
    .innerJoin(s.finOrders, eq(s.finOrders.id, s.finLines.orderId));
  const artists = (await db.select({ id: s.artists.id, name: s.artists.name }).from(s.artists)).sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(artists.map((a) => [a.id, a.name]));
  const workIds = [...new Set(rows.map((r) => r.line.workId).filter((x): x is string => !!x))];
  const works = workIds.length ? await db.select({ id: s.works.id, title: s.works.title }).from(s.works).where(inArray(s.works.id, workIds)) : [];
  const workTitles = new Map(works.map((w) => [w.id, w.title]));
  const takeovers = await loadTakeovers();

  const ins: (LineIn & { r: (typeof rows)[number] })[] = rows.map((r) => ({
    r,
    id: r.line.id,
    orderDate: r.order.createdAt,
    cancelled: !!r.order.cancelledAt,
    kind: r.line.kind,
    artistId: r.line.artistId,
    workId: r.line.workId,
    quantity: r.line.quantity,
    currentQuantity: r.line.currentQuantity,
    netPrice: Number(r.line.netPrice),
    sharePct: num(r.line.sharePct),
    amountOverride: num(r.line.amountOverride),
    paidAmount: num(r.line.paidAmount),
    payoutId: r.line.payoutId,
  }));
  const computed = computeLines(ins, takeovers);
  const out: SaleRow[] = ins.map(({ r, ...l }) => ({
    ...l,
    orderId: r.order.id,
    orderName: r.order.name,
    source: r.order.source,
    gateways: r.order.gateways,
    title: r.line.title,
    vendor: r.line.vendor,
    listPrice: num(r.line.listPrice),
    matchedBy: r.line.matchedBy,
    note: r.line.note,
    artistName: l.artistId ? names.get(l.artistId) ?? null : null,
    workTitle: l.workId ? workTitles.get(l.workId) ?? null : null,
    suggestedArtistId: !l.artistId && l.kind === "sale" ? suggestArtist(r.line.title, artists) : null,
    out: computed.get(l.id)!,
  }));
  out.sort((a, b) => b.orderDate.getTime() - a.orderDate.getTime() || a.id.localeCompare(b.id));
  return { rows: out, takeovers, artists };
}

/** What each artist is owed right now and later, from sales plus adjustments not yet paid. */
export async function loadBalances(sales?: SaleRow[]): Promise<ArtistBalance[]> {
  const rows = sales ?? (await loadSales()).rows;
  const today = localDay(new Date());
  const adjustments = await db
    .select({ a: s.finAdjustments, name: s.artists.name })
    .from(s.finAdjustments)
    .innerJoin(s.artists, eq(s.artists.id, s.finAdjustments.artistId))
    .where(and(isNull(s.finAdjustments.payoutId), isNull(s.finAdjustments.deletedAt)));
  const map = new Map<string, ArtistBalance>();
  const get = (id: string, name: string) => {
    let b = map.get(id);
    if (!b) map.set(id, (b = { artistId: id, name, dueNow: 0, later: 0, nextDue: null, items: [] }));
    return b;
  };
  for (const r of rows) {
    if (!r.artistId || (r.out.status !== "due" && r.out.status !== "upcoming")) continue;
    get(r.artistId, r.artistName ?? r.artistId).items.push({
      key: `line:${r.id}`,
      date: localDay(r.orderDate),
      dueOn: r.out.dueOn,
      label: `${r.orderName} · ${r.workTitle ?? r.title} · ${r.out.rule}`,
      amount: r.out.artistAmount,
      due: r.out.status === "due",
    });
  }
  for (const { a, name } of adjustments) {
    get(a.artistId, name).items.push({ key: `adj:${a.id}`, date: localDay(a.createdAt), dueOn: a.dueOn, label: a.label, amount: Number(a.amount), due: a.dueOn <= today });
  }
  for (const b of map.values()) {
    b.items.sort((x, y) => x.dueOn.localeCompare(y.dueOn));
    b.dueNow = cents(b.items.filter((i) => i.due).reduce((n, i) => n + i.amount, 0));
    b.later = cents(b.items.filter((i) => !i.due).reduce((n, i) => n + i.amount, 0));
    // Earliest due date, overdue ones included, so the list reads in the order to pay.
    b.nextDue = b.items[0]?.dueOn ?? null;
  }
  return [...map.values()].sort((a, b) => (a.nextDue ?? "9999").localeCompare(b.nextDue ?? "9999") || a.name.localeCompare(b.name));
}

export async function loadPayouts(limit = 200): Promise<PayoutRow[]> {
  const rows = await db
    .select({ p: s.finPayouts, name: s.artists.name })
    .from(s.finPayouts)
    .innerJoin(s.artists, eq(s.artists.id, s.finPayouts.artistId));
  return rows
    .map(({ p, name }) => ({ id: p.id, artistId: p.artistId, artistName: name, amount: Number(p.amount), paidOn: p.paidOn, method: p.method, reference: p.reference, note: p.note, voidedAt: p.voidedAt }))
    .sort((a, b) => b.paidOn.localeCompare(a.paidOn))
    .slice(0, limit);
}

/** Paid per artist per calendar year (for deciding who needs a W-9 / 1099). */
export async function loadYearTotals(year: number) {
  const payouts = (await loadPayouts(100_000)).filter((p) => !p.voidedAt && p.paidOn.startsWith(String(year)));
  const map = new Map<string, { artistId: string; name: string; paid: number; payouts: number }>();
  for (const p of payouts) {
    const t = map.get(p.artistId) ?? { artistId: p.artistId, name: p.artistName, paid: 0, payouts: 0 };
    t.paid = cents(t.paid + p.amount);
    t.payouts++;
    map.set(p.artistId, t);
  }
  return [...map.values()].sort((a, b) => b.paid - a.paid);
}

/** The amount above which a 1099-NEC is generally needed, by the year the payments were made. */
export const reportingThreshold = (year: number) => (year >= 2026 ? 2000 : 600);
