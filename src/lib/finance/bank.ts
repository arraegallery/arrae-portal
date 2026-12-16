import { createHash } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { newId } from "@/lib/schedule";
import { claimSetupToken, fetchAccounts, seal, sfProblems, unseal, type SfAccountSet } from "./simplefin";
import { openToken, sealToken, tellerConfigured, tellerGet, type TellerAccount, type TellerBalance, type TellerTxn } from "./teller";

const CATEGORIES_KEY = "finance_categories";

/** ARRAE's categories. In = money coming in, Out = money going out. Editable on the Bank page. */
export const DEFAULT_CATEGORIES = {
  in: ["Shopify payout", "Other sales (cash, Zelle, check)", "Takeover fees & deposits", "Class & event income", "Refund received", "Owner money in", "Transfer between accounts", "Other income"],
  out: [
    "Artist payout",
    "Takeover deposit returned",
    "Rent",
    "Utilities & internet",
    "Framing & supplies",
    "Shipping & packing",
    "Marketing & ads",
    "Software & subscriptions",
    "Gallery Assistants & interns",
    "Events & openings",
    "Bank & card fees",
    "Insurance",
    "Taxes & licenses",
    "Meals & travel",
    "Repairs & maintenance",
    "Owner draw",
    "Transfer between accounts",
    "Other expense",
  ],
};
export type Categories = typeof DEFAULT_CATEGORIES;

export async function getCategories(): Promise<Categories> {
  const [row] = await db.select().from(s.appSettings).where(eq(s.appSettings.key, CATEGORIES_KEY));
  if (!row) return DEFAULT_CATEGORIES;
  try {
    const v = JSON.parse(row.value) as Categories;
    return { in: v.in?.length ? v.in : DEFAULT_CATEGORIES.in, out: v.out?.length ? v.out : DEFAULT_CATEGORIES.out };
  } catch {
    return DEFAULT_CATEGORIES;
  }
}

export async function saveCategories(c: Categories) {
  const value = JSON.stringify(c);
  await db.insert(s.appSettings).values({ key: CATEGORIES_KEY, value }).onConflictDoUpdate({ target: s.appSettings.key, set: { value } });
}

const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** Built-in guesses, used only when no rule of Anai's matches. */
function guessCategory(description: string, amount: number): string | null {
  const d = description.toLowerCase();
  if (amount > 0 && /shopify/.test(d)) return "Shopify payout";
  if (amount < 0 && /shopify/.test(d)) return "Software & subscriptions";
  if (/online transfer|transfer (to|from) (chk|sav|checking|savings)|^transfer/.test(d)) return "Transfer between accounts";
  if (amount < 0 && /(service fee|monthly fee|overdraft|wire fee|intl fee|foreign transaction)/.test(d)) return "Bank & card fees";
  if (amount < 0 && /(usps|ups store|fedex|pirate ship|shippo|uline)/.test(d)) return "Shipping & packing";
  if (amount < 0 && /(meta|facebk|facebook ads|google ads|instagram)/.test(d)) return "Marketing & ads";
  if (amount < 0 && /(adobe|canva|google \*gsuite|google workspace|squarespace|airtable|zapier|vercel|supabase|anthropic|claude|resend|porkbun|notion|todoist)/.test(d)) return "Software & subscriptions";
  if (amount < 0 && /(fpl|comcast|xfinity|at&t|verizon|t-mobile|att\*)/.test(d)) return "Utilities & internet";
  if (amount < 0 && /(michaels|blick|hobby lobby|home depot|lowe'?s|framing)/.test(d)) return "Framing & supplies";
  return null;
}

export type Rule = { id: string; match: string; category: string };

export function categorize(description: string, counterparty: string | null, amount: number, rules: Rule[]): { category: string | null; by: "rule" | "auto" | null } {
  const squash = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
  const text = squash(`${description} ${counterparty ?? ""}`);
  // Longest rule first, so "zelle payment to ernie" beats "zelle".
  for (const r of [...rules].sort((a, b) => b.match.length - a.match.length)) if (r.match && text.includes(squash(r.match))) return { category: r.category, by: "rule" };
  const g = guessCategory(description, amount);
  return g ? { category: g, by: "auto" } : { category: null, by: null };
}

async function upsertTxns(accountId: string, txns: { id: string; postedOn: string; amount: number; description: string; counterparty: string | null; bankCategory: string | null; status: string }[]) {
  if (!txns.length) return { added: 0, updated: 0 };
  const rules = await db.select().from(s.finBankRules);
  const ids = txns.map((t) => t.id);
  const existing = new Map<string, { category: string | null; categorizedBy: string | null }>();
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db.select({ id: s.finBankTxns.id, category: s.finBankTxns.category, categorizedBy: s.finBankTxns.categorizedBy }).from(s.finBankTxns).where(inArray(s.finBankTxns.id, ids.slice(i, i + 500)));
    for (const r of rows) existing.set(r.id, r);
  }
  let added = 0;
  let updated = 0;
  for (const t of txns) {
    const before = existing.get(t.id);
    const base = { postedOn: t.postedOn, amount: money(t.amount), description: t.description, counterparty: t.counterparty, bankCategory: t.bankCategory, status: t.status };
    if (!before) {
      const c = categorize(t.description, t.counterparty, t.amount, rules);
      await db.insert(s.finBankTxns).values({ id: t.id, accountId, ...base, category: c.category, categorizedBy: c.by });
      added++;
    } else {
      const c = before.categorizedBy === "manual" ? null : categorize(t.description, t.counterparty, t.amount, rules);
      await db
        .update(s.finBankTxns)
        .set(c && !before.category ? { ...base, category: c.category, categorizedBy: c.by } : base)
        .where(eq(s.finBankTxns.id, t.id));
      updated++;
    }
  }
  return { added, updated };
}

// ---------- Teller ----------

/** Called after Teller Connect succeeds: saves every account the enrollment shares, then pulls 90 days. */
export async function saveTellerEnrollment(accessToken: string, enrollmentId: string) {
  const accounts = await tellerGet<TellerAccount[]>("/accounts", accessToken);
  const sealed = sealToken(accessToken);
  const saved: string[] = [];
  for (const a of accounts) {
    const [have] = await db.select({ id: s.finBankAccounts.id }).from(s.finBankAccounts).where(eq(s.finBankAccounts.tellerAccountId, a.id));
    const values = {
      name: a.name,
      institution: a.institution?.name ?? null,
      mask: a.last_four,
      kind: a.subtype || a.type,
      source: "teller",
      tellerAccountId: a.id,
      tellerEnrollmentId: enrollmentId || a.enrollment_id,
      tokenEnc: sealed,
      lastError: null,
      hiddenAt: null,
    };
    const id = have?.id ?? newId("bank");
    if (have) await db.update(s.finBankAccounts).set(values).where(eq(s.finBankAccounts.id, id));
    else await db.insert(s.finBankAccounts).values({ id, ...values });
    saved.push(id);
  }
  for (const id of saved) await syncTellerAccount(id, 90);
  return saved.length;
}

export async function syncTellerAccount(accountId: string, days = 14) {
  const [acc] = await db.select().from(s.finBankAccounts).where(eq(s.finBankAccounts.id, accountId));
  if (!acc?.tokenEnc || !acc.tellerAccountId) return { added: 0, updated: 0 };
  try {
    const token = openToken(acc.tokenEnc);
    const start = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const list: TellerTxn[] = [];
    let fromId: string | null = null;
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ start_date: start, count: "250" });
      if (fromId) q.set("from_id", fromId);
      const batch = await tellerGet<TellerTxn[]>(`/accounts/${acc.tellerAccountId}/transactions?${q}`, token);
      list.push(...batch);
      if (batch.length < 250) break;
      fromId = batch[batch.length - 1].id;
    }
    const sign = acc.flipSign ? -1 : 1;
    const r = await upsertTxns(
      accountId,
      list.map((t) => ({
        id: t.id,
        postedOn: t.date,
        amount: sign * Number(t.amount),
        description: t.description,
        counterparty: t.details?.counterparty?.name ?? null,
        bankCategory: t.details?.category ?? null,
        status: t.status === "pending" ? "pending" : "posted",
      })),
    );
    let balance: string | null = acc.balance;
    try {
      const b = await tellerGet<TellerBalance>(`/accounts/${acc.tellerAccountId}/balances`, token);
      balance = b.ledger ?? b.available ?? balance;
    } catch {}
    await db.update(s.finBankAccounts).set({ lastSyncAt: new Date(), lastError: null, balance: balance == null ? null : money(Number(balance)) }).where(eq(s.finBankAccounts.id, accountId));
    return r;
  } catch (e) {
    await db.update(s.finBankAccounts).set({ lastError: (e as Error).message }).where(eq(s.finBankAccounts.id, accountId));
    throw e;
  }
}

// ---------- SimpleFIN Bridge ----------
// Accounts reuse the teller_* columns: tellerAccountId = "sf:<SimpleFIN account id>",
// tellerEnrollmentId = SimpleFIN connection id, tokenEnc = the sealed Access URL.

const sfKey = (id: string) => `sf:${id}`;

/** What SimpleFIN said about the balance: when Chase last reported it, and the available amount. */
export type SimplefinMeta = { balanceDate: string | null; available: number | null; pending: number; checkedAt: string };
export const simplefinMetaKey = (accountId: string) => `simplefin_meta:${accountId}`;

export async function loadSimplefinMeta(accountIds: string[]) {
  const out = new Map<string, SimplefinMeta>();
  if (!accountIds.length) return out;
  const rows = await db.select().from(s.appSettings).where(inArray(s.appSettings.key, accountIds.map(simplefinMetaKey)));
  for (const r of rows) {
    try {
      out.set(r.key.slice("simplefin_meta:".length), JSON.parse(String(r.value)) as SimplefinMeta);
    } catch {}
  }
  return out;
}

async function storeSimplefin(set: SfAccountSet, sealed: string, recent = true) {
  const conn = new Map((set.connections ?? []).map((c) => [c.conn_id, c.org_name || c.name || null]));
  let added = 0;
  const ids: string[] = [];
  for (const a of set.accounts) {
    const [have] = await db.select({ id: s.finBankAccounts.id, flipSign: s.finBankAccounts.flipSign, hiddenAt: s.finBankAccounts.hiddenAt }).from(s.finBankAccounts).where(eq(s.finBankAccounts.tellerAccountId, sfKey(a.id)));
    if (have?.hiddenAt) continue;
    const id = have?.id ?? newId("bank");
    const values = {
      name: a.name,
      institution: a.org?.name ?? (a.conn_id ? conn.get(a.conn_id) ?? null : null),
      mask: a.name.match(/(\d{4})\)?\s*$/)?.[1] ?? null,
      kind: null,
      source: "simplefin",
      tellerAccountId: sfKey(a.id),
      tellerEnrollmentId: a.conn_id ?? null,
      tokenEnc: sealed,
      balance: money(Number(a.balance)),
      lastSyncAt: new Date(),
      lastError: null,
    };
    if (have) await db.update(s.finBankAccounts).set(values).where(eq(s.finBankAccounts.id, id));
    else await db.insert(s.finBankAccounts).values({ id, ...values });
    ids.push(id);
    const sign = have?.flipSign ? -1 : 1;
    const txns = a.transactions ?? [];
    const pendingCount = txns.filter((t) => t.pending).length;
    if (recent) {
      // Pending lines get a new id once Chase posts them, so drop the old pending copies first
      // (unless Anai categorized one by hand or linked it to a payout).
      const keep = new Set(txns.map((t) => `sf_${a.id}_${t.id}`.slice(0, 200)));
      const stale = await db
        .select({ id: s.finBankTxns.id, categorizedBy: s.finBankTxns.categorizedBy, payoutId: s.finBankTxns.payoutId })
        .from(s.finBankTxns)
        .where(and(eq(s.finBankTxns.accountId, id), eq(s.finBankTxns.status, "pending")));
      const drop = stale.filter((r) => !keep.has(r.id) && r.categorizedBy !== "manual" && !r.payoutId).map((r) => r.id);
      if (drop.length) await db.delete(s.finBankTxns).where(inArray(s.finBankTxns.id, drop));
      const bd = a["balance-date"];
      const meta: SimplefinMeta = {
        balanceDate: bd ? new Date(bd * 1000).toISOString() : null,
        available: a["available-balance"] != null && a["available-balance"] !== "" ? Number(money(Number(a["available-balance"]))) : null,
        pending: pendingCount,
        checkedAt: new Date().toISOString(),
      };
      const value = JSON.stringify(meta);
      await db.insert(s.appSettings).values({ key: simplefinMetaKey(id), value }).onConflictDoUpdate({ target: s.appSettings.key, set: { value } });
    }
    const r = await upsertTxns(
      id,
      txns
        .map((t) => ({
          id: `sf_${a.id}_${t.id}`.slice(0, 200),
          postedOn: new Date((t.posted || t.transacted_at || 0) * 1000).toLocaleDateString("en-CA", { timeZone: "America/New_York" }),
          amount: sign * Number(t.amount),
          description: t.description || t.payee || t.memo || "(no description)",
          counterparty: t.payee && t.payee !== t.description ? t.payee : null,
          bankCategory: null,
          status: t.pending ? "pending" : "posted",
        })),
    );
    added += r.added;
  }
  return { added, ids };
}

/** First link: Setup Token from SimpleFIN → accounts + the last 90 days. */
export async function connectSimplefin(setupToken: string) {
  const access = await claimSetupToken(setupToken);
  const sealed = seal(access);
  // Two windows of 45 days: Bridge asks for 45 days or less per request.
  const set = await fetchAccounts(access, 45);
  if (!set.accounts.length) {
    const why = sfProblems(set);
    throw new Error(why.length ? `SimpleFIN: ${why[0]}` : "SimpleFIN is linked but has no accounts yet. In SimpleFIN, finish connecting Chase, then press Refresh from bank here.");
  }
  const r = await storeSimplefin(set, sealed);
  let older = 0;
  try {
    older = (await storeSimplefin(await fetchAccounts(access, 89, 44), sealed, false)).added;
  } catch {}
  return { accounts: r.ids.length, added: r.added + older, problems: sfProblems(set) };
}

/** One request per SimpleFIN link (Bridge allows about 24 a day), last `days` days. */
export async function syncSimplefin(days = 14) {
  const rows = await db.select({ id: s.finBankAccounts.id, tokenEnc: s.finBankAccounts.tokenEnc }).from(s.finBankAccounts).where(and(eq(s.finBankAccounts.source, "simplefin"), isNull(s.finBankAccounts.hiddenAt)));
  const links = new Map<string, string[]>();
  for (const r of rows) if (r.tokenEnc) links.set(r.tokenEnc, [...(links.get(r.tokenEnc) ?? []), r.id]);
  let added = 0;
  const errors: string[] = [];
  for (const [sealed, ids] of links) {
    try {
      const set = await fetchAccounts(unseal(sealed), days);
      added += (await storeSimplefin(set, sealed)).added;
      const problems = sfProblems(set);
      if (problems.length) {
        await db.update(s.finBankAccounts).set({ lastError: problems[0] }).where(inArray(s.finBankAccounts.id, ids));
        errors.push(problems[0]);
      }
    } catch (e) {
      await db.update(s.finBankAccounts).set({ lastError: (e as Error).message }).where(inArray(s.finBankAccounts.id, ids));
      errors.push((e as Error).message);
    }
  }
  return { accounts: rows.length, added, errors };
}

/** Daily: every linked account, last 14 days. */
export async function syncAllBanks() {
  const sf = await syncSimplefin();
  if (!tellerConfigured()) return sf;
  const accounts = await db.select({ id: s.finBankAccounts.id }).from(s.finBankAccounts).where(and(eq(s.finBankAccounts.source, "teller"), isNull(s.finBankAccounts.hiddenAt)));
  let added = sf.added;
  const errors: string[] = [...sf.errors];
  for (const a of accounts) {
    try {
      added += (await syncTellerAccount(a.id)).added;
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  return { accounts: accounts.length + sf.accounts, added, errors };
}

// ---------- Statement upload (CSV) ----------

/** RFC 4180-ish CSV: quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const t = text.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const toYmd = (v: string) => {
  const m = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const iso = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
};
const toNum = (v: string) => {
  const t = v.replace(/[$,\s]/g, "");
  const neg = /^\(.*\)$/.test(t);
  const n = Number(t.replace(/[()]/g, ""));
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
};

/**
 * Reads a Chase (or most other banks') CSV export. Chase checking: Details, Posting Date,
 * Description, Amount, Type, Balance, Check or Slip #. Chase cards: Transaction Date, Post
 * Date, Description, Category, Type, Amount, Memo. Others: Date + Description + Amount, or
 * Debit/Credit columns.
 */
export function readStatement(text: string): { rows: { postedOn: string; amount: number; description: string; bankCategory: string | null }[]; skipped: number } {
  const all = parseCsv(text);
  if (all.length < 2) throw new Error("That file has no rows. Download it again as CSV.");
  const head = all[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  const dateCol = col("posting date", "post date", "date", "transaction date", "posted date");
  const descCol = col("description", "payee", "name", "memo");
  const amountCol = col("amount");
  const debitCol = col("debit", "withdrawal", "withdrawals");
  const creditCol = col("credit", "deposit", "deposits");
  const catCol = col("category");
  if (dateCol < 0 || descCol < 0 || (amountCol < 0 && debitCol < 0 && creditCol < 0))
    throw new Error("I couldn't find the Date, Description and Amount columns. In Chase, use Download account activity → CSV.");
  const rows: { postedOn: string; amount: number; description: string; bankCategory: string | null }[] = [];
  let skipped = 0;
  for (const r of all.slice(1)) {
    const postedOn = toYmd(r[dateCol] ?? "");
    let amount = amountCol >= 0 ? toNum(r[amountCol] ?? "") : NaN;
    if (amountCol < 0) {
      const debit = debitCol >= 0 && r[debitCol]?.trim() ? Math.abs(toNum(r[debitCol])) : 0;
      const credit = creditCol >= 0 && r[creditCol]?.trim() ? Math.abs(toNum(r[creditCol])) : 0;
      amount = credit - debit;
    }
    const description = (r[descCol] ?? "").replace(/\s+/g, " ").trim();
    if (!postedOn || !Number.isFinite(amount) || !description) {
      skipped++;
      continue;
    }
    rows.push({ postedOn, amount, description, bankCategory: catCol >= 0 ? r[catCol]?.trim() || null : null });
  }
  return { rows, skipped };
}

/** Saves an uploaded statement into an account. Lines already saved (same date, amount, description) are skipped. */
export async function importStatement(accountId: string, text: string, flip: boolean) {
  const { rows, skipped } = readStatement(text);
  // Identical lines on the same day (two $35 sales) are told apart by their order in the file.
  const seen = new Map<string, number>();
  const txns = rows.map((r) => {
    const amount = flip ? -r.amount : r.amount;
    const base = `${accountId}|${r.postedOn}|${money(amount)}|${r.description.toLowerCase()}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { id: `csv_${createHash("sha1").update(`${base}|${n}`).digest("hex").slice(0, 24)}`, postedOn: r.postedOn, amount, description: r.description, counterparty: null, bankCategory: r.bankCategory, status: "posted" };
  });
  const r = await upsertTxns(accountId, txns);
  await db.update(s.finBankAccounts).set({ lastSyncAt: new Date(), lastError: null }).where(eq(s.finBankAccounts.id, accountId));
  return { ...r, skipped, total: rows.length };
}
