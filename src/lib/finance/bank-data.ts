import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { getCategories, type Categories } from "./bank";
import { cents } from "./compute";
import { loadBalances, type ArtistBalance } from "./data";
import { norm } from "./match";

export type PayoutHint =
  | { kind: "link"; payoutId: string; label: string }
  | { kind: "record"; artistId: string; keys: string[]; label: string }
  | { kind: "look"; artistId: string; label: string };

export type BankRow = {
  id: string;
  accountId: string;
  accountName: string;
  postedOn: string;
  amount: number;
  description: string;
  counterparty: string | null;
  bankCategory: string | null;
  status: string;
  category: string | null;
  categorizedBy: string | null;
  payoutId: string | null;
  payoutLabel: string | null;
  hint: PayoutHint | null;
};

const DAY = 86_400_000;
const near = (a: string, b: string, days: number) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= days * DAY;

/** An artist named in a Zelle/transfer description ("Zelle payment to Ernie Rodriguez JPM99…"). */
function artistInText(text: string, balances: ArtistBalance[], artists: { id: string; name: string }[]) {
  const t = ` ${norm(text)} `;
  const hits = artists.filter((a) => {
    const n = norm(a.name);
    return n.length >= 5 && t.includes(` ${n} `);
  });
  if (hits.length === 1) return hits[0];
  // Prefer someone who is owed money.
  const owed = hits.filter((h) => balances.some((b) => b.artistId === h.id));
  return owed.length === 1 ? owed[0] : null;
}

/** Owed items that add up exactly to the amount: all due now, everything, or one item. */
function exactItems(b: ArtistBalance, amount: number): string[] | null {
  const due = b.items.filter((i) => i.due);
  if (due.length && cents(due.reduce((n, i) => n + i.amount, 0)) === amount) return due.map((i) => i.key);
  if (cents(b.items.reduce((n, i) => n + i.amount, 0)) === amount) return b.items.map((i) => i.key);
  const one = b.items.find((i) => cents(i.amount) === amount);
  return one ? [one.key] : null;
}

export async function loadBank(opts: { from: string; to: string; accountId?: string }) {
  const where = [gte(s.finBankTxns.postedOn, opts.from), lte(s.finBankTxns.postedOn, opts.to)];
  if (opts.accountId) where.push(eq(s.finBankTxns.accountId, opts.accountId));
  const txns = await db.select().from(s.finBankTxns).where(and(...where));
  const accounts = await db.select().from(s.finBankAccounts).where(isNull(s.finBankAccounts.hiddenAt));
  const allAccounts = await db.select({ id: s.finBankAccounts.id, name: s.finBankAccounts.name, mask: s.finBankAccounts.mask }).from(s.finBankAccounts);
  const accName = new Map(allAccounts.map((a) => [a.id, a.mask ? `${a.name} ··${a.mask}` : a.name]));
  const payouts = await db
    .select({ p: s.finPayouts, name: s.artists.name })
    .from(s.finPayouts)
    .innerJoin(s.artists, eq(s.artists.id, s.finPayouts.artistId))
    .where(isNull(s.finPayouts.voidedAt));
  const linked = new Set(txns.map((t) => t.payoutId).filter(Boolean));
  const allLinked = new Set((await db.select({ p: s.finBankTxns.payoutId }).from(s.finBankTxns)).map((r) => r.p).filter(Boolean));
  const balances = await loadBalances();
  const artists = await db.select({ id: s.artists.id, name: s.artists.name }).from(s.artists);
  const categories: Categories = await getCategories();

  const rows: BankRow[] = txns.map((t) => {
    const amount = Number(t.amount);
    const paid = t.payoutId ? payouts.find((p) => p.p.id === t.payoutId) : undefined;
    let hint: PayoutHint | null = null;
    if (!t.payoutId && amount < 0 && (!t.category || t.category === "Artist payout")) {
      const owed = cents(-amount);
      const match = payouts.find((p) => !allLinked.has(p.p.id) && !linked.has(p.p.id) && cents(Number(p.p.amount)) === owed && near(p.p.paidOn, t.postedOn, 7));
      if (match) hint = { kind: "link", payoutId: match.p.id, label: `Matches the ${match.name} payout recorded ${match.p.paidOn}` };
      else {
        const who = artistInText(`${t.description} ${t.counterparty ?? ""}`, balances, artists);
        if (who) {
          const b = balances.find((x) => x.artistId === who.id);
          const keys = b ? exactItems(b, owed) : null;
          hint = keys
            ? { kind: "record", artistId: who.id, keys, label: `Looks like ${who.name}'s payout (${keys.length} sale${keys.length === 1 ? "" : "s"} add up to this)` }
            : { kind: "look", artistId: who.id, label: `Paid to ${who.name}? It doesn't add up to what they're owed. Check Artist payouts.` };
        }
      }
    }
    return {
      id: t.id,
      accountId: t.accountId,
      accountName: accName.get(t.accountId) ?? "",
      postedOn: t.postedOn,
      amount,
      description: t.description,
      counterparty: t.counterparty,
      bankCategory: t.bankCategory,
      status: t.status,
      category: t.category,
      categorizedBy: t.categorizedBy,
      payoutId: t.payoutId,
      payoutLabel: paid ? `Payout to ${paid.name}, ${paid.p.paidOn}` : null,
      hint,
    };
  });
  rows.sort((a, b) => b.postedOn.localeCompare(a.postedOn) || a.id.localeCompare(b.id));
  const rules = await db.select().from(s.finBankRules);
  return { rows, accounts, categories, rules };
}

/** Money in and out per category for each month in the range. */
export async function loadSummary(months: string[]) {
  const from = `${months[0]}-01`;
  const last = months[months.length - 1];
  const [y, m] = last.split("-").map(Number);
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const txns = await db
    .select({ postedOn: s.finBankTxns.postedOn, amount: s.finBankTxns.amount, category: s.finBankTxns.category, status: s.finBankTxns.status })
    .from(s.finBankTxns)
    .innerJoin(s.finBankAccounts, eq(s.finBankAccounts.id, s.finBankTxns.accountId))
    .where(and(gte(s.finBankTxns.postedOn, from), lte(s.finBankTxns.postedOn, to), isNull(s.finBankAccounts.hiddenAt)));
  const table = new Map<string, Map<string, number>>(); // category → month → amount
  const totals = new Map<string, { in: number; out: number }>();
  for (const t of txns) {
    if (t.status === "pending") continue;
    const month = t.postedOn.slice(0, 7);
    const amount = Number(t.amount);
    const cat = t.category ?? (amount >= 0 ? "Not sorted yet (in)" : "Not sorted yet (out)");
    if (cat === "Transfer between accounts") continue;
    const row = table.get(cat) ?? new Map<string, number>();
    row.set(month, cents((row.get(month) ?? 0) + amount));
    table.set(cat, row);
    const tot = totals.get(month) ?? { in: 0, out: 0 };
    if (amount >= 0) tot.in = cents(tot.in + amount);
    else tot.out = cents(tot.out + amount);
    totals.set(month, tot);
  }
  return { table, totals, categories: await getCategories() };
}
