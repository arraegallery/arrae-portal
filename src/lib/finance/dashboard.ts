import { and, gte, isNull } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { loadSimplefinMeta } from "./bank";
import { localDay } from "./compute";
import { loadBalances, loadSales } from "./data";

/** Finance cards for the owner's home dashboard. Only the cards on the layout are loaded. */
export const FINANCE_CARD_IDS = ["fin-payouts", "fin-sales", "fin-bank"] as const;

export type FinanceCards = Awaited<ReturnType<typeof getFinanceCards>>;

export async function getFinanceCards(layout: (string | null)[], today: string) {
  const want = new Set(layout.filter(Boolean) as string[]);
  const month = today.slice(0, 7);
  const lastMonthD = new Date(`${month}-01T12:00:00Z`);
  lastMonthD.setUTCMonth(lastMonthD.getUTCMonth() - 1);
  const lastMonth = lastMonthD.toISOString().slice(0, 7);
  const out: {
    payouts?: { dueNow: number; later: number; rows: { artistId: string; name: string; amount: number; dueOn: string | null; overdue: boolean }[] };
    sales?: { month: string; thisMonth: number; lastMonth: number; count: number; rows: { id: string; date: string; title: string; artist: string | null; net: number }[] };
    bank?: {
      accounts: { id: string; name: string; mask: string | null; balance: number | null; balanceDate: string | null; lastError: string | null }[];
      moneyIn: number;
      moneyOut: number;
      unsorted: number;
      rows: { id: string; date: string; description: string; amount: number; category: string | null; pending: boolean }[];
    };
  } = {};

  if (want.has("fin-payouts") || want.has("fin-sales")) {
    const { rows } = await loadSales();
    if (want.has("fin-sales")) {
      const real = rows.filter((r) => r.kind !== "ignore" && !r.cancelled);
      const inMonth = (m: string) => real.filter((r) => localDay(r.orderDate).startsWith(m));
      const sum = (xs: typeof real) => Math.round(xs.reduce((n, r) => n + r.out.net, 0) * 100) / 100;
      out.sales = {
        month,
        thisMonth: sum(inMonth(month)),
        lastMonth: sum(inMonth(lastMonth)),
        count: inMonth(month).length,
        rows: real.slice(0, 15).map((r) => ({ id: r.id, date: localDay(r.orderDate), title: r.title, artist: r.artistName, net: r.out.net })),
      };
    }
    if (want.has("fin-payouts")) {
      const b = await loadBalances(rows);
      out.payouts = {
        dueNow: Math.round(b.reduce((n, x) => n + x.dueNow, 0) * 100) / 100,
        later: Math.round(b.reduce((n, x) => n + x.later, 0) * 100) / 100,
        rows: b
          .filter((x) => x.dueNow + x.later > 0)
          .map((x) => ({ artistId: x.artistId, name: x.name, amount: Math.round((x.dueNow + x.later) * 100) / 100, dueOn: x.nextDue, overdue: x.dueNow > 0 })),
      };
    }
  }

  if (want.has("fin-bank")) {
    const accounts = await db.select().from(s.finBankAccounts).where(isNull(s.finBankAccounts.hiddenAt));
    const visible = new Set(accounts.map((a) => a.id));
    const all = (await db.select().from(s.finBankTxns).where(and(gte(s.finBankTxns.postedOn, `${month}-01`)))).filter((t) => visible.has(t.accountId));
    const txns = all.filter((t) => t.status !== "pending");
    const meta = await loadSimplefinMeta(accounts.map((a) => a.id));
    const counted = txns.filter((t) => t.category !== "Transfer between accounts");
    const amt = (v: string) => Number(v);
    out.bank = {
      accounts: accounts.map((a) => ({ id: a.id, name: a.name, mask: a.mask, balance: a.balance == null ? null : Number(a.balance), balanceDate: meta.get(a.id)?.balanceDate ?? null, lastError: a.lastError })),
      moneyIn: Math.round(counted.filter((t) => amt(t.amount) > 0).reduce((n, t) => n + amt(t.amount), 0) * 100) / 100,
      moneyOut: Math.round(counted.filter((t) => amt(t.amount) < 0).reduce((n, t) => n - amt(t.amount), 0) * 100) / 100,
      unsorted: txns.filter((t) => !t.category).length,
      rows: all
        .sort((a, b) => b.postedOn.localeCompare(a.postedOn))
        .slice(0, 12)
        .map((t) => ({ id: t.id, date: t.postedOn, description: t.counterparty || t.description, amount: amt(t.amount), category: t.category, pending: t.status === "pending" })),
    };
  }
  return out;
}
