"use server";

import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema as s } from "@/db";
import { asResult } from "@/lib/action-result";
import { categorize, getCategories, importStatement, saveCategories, connectSimplefin, saveTellerEnrollment, syncAllBanks, syncSimplefin, syncTellerAccount, type Categories } from "@/lib/finance/bank";
import { recordPayout } from "@/lib/finance/payouts";
import { tellerConfigured, tellerDiagnose } from "@/lib/finance/teller";
import { newId } from "@/lib/schedule";
import { requireOwner } from "@/lib/team";

const done = () => revalidatePath("/admin/finance", "layout");

export async function connectTeller(accessToken: string, enrollmentId: string) {
  return asResult(async () => {
    await requireOwner();
    if (!tellerConfigured()) throw new Error("Teller isn't set up in Vercel yet. See the setup steps on this page.");
    if (!/^token_[A-Za-z0-9]+$/.test(accessToken)) throw new Error("Teller didn't send a valid access token. Try again.");
    const n = await saveTellerEnrollment(accessToken, enrollmentId);
    done();
    return { accounts: n };
  });
}

/** Links the bank through SimpleFIN with the Setup Token Anai copies from SimpleFIN. */
export async function connectBankWithSimplefin(setupToken: string) {
  return asResult(async () => {
    await requireOwner();
    if (!setupToken.trim()) throw new Error("Paste the Setup Token from SimpleFIN first.");
    const r = await connectSimplefin(setupToken);
    done();
    return r;
  });
}

export async function refreshBanks(accountId?: string) {
  return asResult(async () => {
    await requireOwner();
    if (accountId) {
      const [acc] = await db.select({ source: s.finBankAccounts.source }).from(s.finBankAccounts).where(eq(s.finBankAccounts.id, accountId));
      if (acc?.source === "simplefin") {
        const r = await syncSimplefin(30);
        done();
        if (r.errors.length) throw new Error(r.errors[0]);
        return { added: r.added };
      }
      const r = await syncTellerAccount(accountId, 30);
      done();
      return { added: r.added };
    }
    const r = await syncAllBanks();
    done();
    if ("errors" in r && r.errors?.length) throw new Error(r.errors[0]);
    return { added: "added" in r ? r.added : 0 };
  });
}

export async function addUploadAccount(name: string) {
  return asResult(async () => {
    await requireOwner();
    if (!name.trim()) throw new Error("Give the account a name, like Chase checking.");
    const id = newId("bank");
    await db.insert(s.finBankAccounts).values({ id, name: name.trim(), source: "upload" });
    done();
    return { id };
  });
}

export async function uploadStatement(accountId: string, text: string, flip: boolean) {
  return asResult(async () => {
    await requireOwner();
    if (text.length > 5_000_000) throw new Error("That file is too big. Download a shorter date range.");
    const r = await importStatement(accountId, text, flip);
    done();
    return r;
  });
}

/** Sorts one transaction. With `ruleText`, every transaction whose description contains it gets the same category from now on. */
export async function setTxnCategory(txnId: string, category: string | null, ruleText: string | null) {
  return asResult(async () => {
    await requireOwner();
    await db.update(s.finBankTxns).set({ category, categorizedBy: category ? "manual" : null }).where(eq(s.finBankTxns.id, txnId));
    let others = 0;
    const match = ruleText?.toLowerCase().replace(/\s+/g, " ").trim();
    if (match && category) {
      if (match.length < 3) throw new Error("The rule's words are too short to be safe.");
      await db.insert(s.finBankRules).values({ id: newId("rule"), match, category });
      // Apply to everything not sorted by hand.
      const rows = await db
        .select({ id: s.finBankTxns.id, description: s.finBankTxns.description, counterparty: s.finBankTxns.counterparty })
        .from(s.finBankTxns)
        .where(or(isNull(s.finBankTxns.categorizedBy), sql`${s.finBankTxns.categorizedBy} <> 'manual'`));
      const ids = rows.filter((r) => `${r.description} ${r.counterparty ?? ""}`.toLowerCase().replace(/\s+/g, " ").includes(match) && r.id !== txnId).map((r) => r.id);
      if (ids.length) await db.update(s.finBankTxns).set({ category, categorizedBy: "rule" }).where(inArray(s.finBankTxns.id, ids));
      others = ids.length;
    }
    done();
    return { others };
  });
}

export async function deleteRule(id: string) {
  return asResult(async () => {
    await requireOwner();
    await db.delete(s.finBankRules).where(eq(s.finBankRules.id, id));
    done();
  });
}

/** Re-runs the rules and built-in guesses on everything not sorted by hand. */
export async function resortAll() {
  return asResult(async () => {
    await requireOwner();
    const rules = await db.select().from(s.finBankRules);
    const rows = await db.select().from(s.finBankTxns).where(or(isNull(s.finBankTxns.categorizedBy), sql`${s.finBankTxns.categorizedBy} <> 'manual'`));
    let changed = 0;
    for (const r of rows) {
      const c = categorize(r.description, r.counterparty, Number(r.amount), rules);
      if (c.category !== r.category) {
        await db.update(s.finBankTxns).set({ category: c.category, categorizedBy: c.by }).where(eq(s.finBankTxns.id, r.id));
        changed++;
      }
    }
    done();
    return { changed };
  });
}

/** Ties a bank debit to a payout already recorded on Artist payouts. */
export async function linkPayout(txnId: string, payoutId: string) {
  return asResult(async () => {
    await requireOwner();
    await db.update(s.finBankTxns).set({ payoutId, category: "Artist payout", categorizedBy: "manual" }).where(eq(s.finBankTxns.id, txnId));
    done();
  });
}

/** Records the artist payout this bank debit paid (marks those sales paid) and ties them together. */
export async function recordPayoutFromTxn(txnId: string, artistId: string, keys: string[]) {
  return asResult(async () => {
    const me = await requireOwner();
    const [t] = await db.select().from(s.finBankTxns).where(and(eq(s.finBankTxns.id, txnId), isNull(s.finBankTxns.payoutId)));
    if (!t) throw new Error("That transaction is already linked to a payout. Reload the page.");
    const method = /zelle/i.test(t.description) ? "Zelle" : /check|chk/i.test(t.description) ? "Check" : "ACH / bank transfer";
    const p = await recordPayout(me, { artistId, keys, paidOn: t.postedOn, method, reference: "", note: `From bank: ${t.description}` });
    if (p.total !== -Number(t.amount)) {
      // Amounts moved since the page loaded: undo rather than record the wrong sum.
      await db.update(s.finPayouts).set({ voidedAt: new Date(), voidedBy: me }).where(eq(s.finPayouts.id, p.id));
      await db.update(s.finLines).set({ payoutId: null, paidAmount: null }).where(eq(s.finLines.payoutId, p.id));
      await db.update(s.finAdjustments).set({ payoutId: null }).where(eq(s.finAdjustments.payoutId, p.id));
      throw new Error("What's owed changed since the page loaded. Reload and try again.");
    }
    await db.update(s.finBankTxns).set({ payoutId: p.id, category: "Artist payout", categorizedBy: "manual" }).where(eq(s.finBankTxns.id, txnId));
    done();
    return { total: p.total };
  });
}

/** Some cards report charges as positive numbers: flip every amount in this account. */
export async function flipAccountSigns(accountId: string) {
  return asResult(async () => {
    await requireOwner();
    const [a] = await db.select({ flip: s.finBankAccounts.flipSign }).from(s.finBankAccounts).where(eq(s.finBankAccounts.id, accountId));
    if (!a) throw new Error("Account not found.");
    await db.update(s.finBankAccounts).set({ flipSign: !a.flip }).where(eq(s.finBankAccounts.id, accountId));
    await db.update(s.finBankTxns).set({ amount: sql`-${s.finBankTxns.amount}` }).where(eq(s.finBankTxns.accountId, accountId));
    done();
  });
}

export async function hideAccount(accountId: string, hidden: boolean) {
  return asResult(async () => {
    await requireOwner();
    await db.update(s.finBankAccounts).set({ hiddenAt: hidden ? new Date() : null, tokenEnc: hidden ? null : undefined }).where(eq(s.finBankAccounts.id, accountId));
    done();
  });
}

export async function updateCategories(next: Categories) {
  return asResult(async () => {
    await requireOwner();
    const clean = (l: string[]) => [...new Set(l.map((x) => x.trim()).filter(Boolean))];
    const c = { in: clean(next.in), out: clean(next.out) };
    if (!c.in.length || !c.out.length) throw new Error("Keep at least one category on each side.");
    await saveCategories(c);
    done();
    return c;
  });
}

export async function currentCategories() {
  await requireOwner();
  return getCategories();
}

export async function checkTellerSetup() {
  return asResult(async () => {
    await requireOwner();
    return tellerDiagnose();
  });
}
