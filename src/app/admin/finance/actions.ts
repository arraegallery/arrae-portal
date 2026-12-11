"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema as s } from "@/db";
import { asResult } from "@/lib/action-result";
import { cents } from "@/lib/finance/compute";
import { recordPayout } from "@/lib/finance/payouts";
import { titleKey } from "@/lib/finance/match";
import { syncShopifyOrders } from "@/lib/finance/sync";
import { newId } from "@/lib/schedule";
import { requireOwner } from "@/lib/team";

const KINDS = new Set(["sale", "deposit", "arrae", "ignore"]);
const done = () => revalidatePath("/admin/finance", "layout");
const money = (n: number) => cents(n).toFixed(2);

export async function refreshFromShopify() {
  return asResult(async () => {
    await requireOwner();
    const r = await syncShopifyOrders();
    done();
    return r;
  });
}

/** Who a sale line belongs to (or that it is ARRAE's own / not a sale). Optionally remembered for the same title. */
export async function setLineMatch(lineId: string, artistId: string | null, kind: string, remember: boolean) {
  return asResult(async () => {
    await requireOwner();
    if (!KINDS.has(kind)) throw new Error("Unknown kind");
    const [line] = await db.select().from(s.finLines).where(eq(s.finLines.id, lineId));
    if (!line) throw new Error("That sale line is gone. Reload the page.");
    if (line.payoutId) throw new Error("This line is already paid. Undo the payout first to change it.");
    const who = kind === "sale" || kind === "deposit" ? artistId : null;
    await db.update(s.finLines).set({ artistId: who, kind, matchedBy: "manual" }).where(eq(s.finLines.id, lineId));
    let others = 0;
    if (remember) {
      const key = titleKey(line.title);
      await db
        .insert(s.finMatchRules)
        .values({ key, artistId: who, kind })
        .onConflictDoUpdate({ target: s.finMatchRules.key, set: { artistId: who, kind } });
      // Same title, not matched by hand, not paid → same answer.
      const same = await db
        .select({ id: s.finLines.id, title: s.finLines.title, matchedBy: s.finLines.matchedBy })
        .from(s.finLines)
        .where(and(isNull(s.finLines.payoutId), isNull(s.finLines.artistId)));
      const ids = same.filter((x) => x.id !== lineId && x.matchedBy !== "manual" && titleKey(x.title) === key).map((x) => x.id);
      if (ids.length) {
        await db.update(s.finLines).set({ artistId: who, kind, matchedBy: "rule" }).where(inArray(s.finLines.id, ids));
        others = ids.length;
      }
    }
    done();
    return { others };
  });
}

/** A different share % or a fixed amount for one line (empty = back to the usual rule). */
export async function setLineAmount(lineId: string, sharePct: number | null, amount: number | null, note: string) {
  return asResult(async () => {
    await requireOwner();
    const [line] = await db.select({ payoutId: s.finLines.payoutId }).from(s.finLines).where(eq(s.finLines.id, lineId));
    if (!line) throw new Error("That sale line is gone. Reload the page.");
    if (line.payoutId) throw new Error("This line is already paid. Undo the payout first to change it.");
    if (sharePct != null && !(sharePct >= 0 && sharePct <= 100)) throw new Error("The share must be between 0 and 100%.");
    if (amount != null && !(amount >= 0)) throw new Error("The amount can't be negative.");
    await db
      .update(s.finLines)
      .set({ sharePct: sharePct == null ? null : String(sharePct), amountOverride: amount == null ? null : money(amount), note: note.trim() || null })
      .where(eq(s.finLines.id, lineId));
    done();
  });
}

/** Records a payment to one artist for the ticked items. */
export async function markPaid(input: { artistId: string; keys: string[]; paidOn: string; method: string; reference: string; note: string }) {
  return asResult(async () => {
    const me = await requireOwner();
    const r = await recordPayout(me, input);
    done();
    return { total: r.total, count: r.count };
  });
}

/** Undo a payout: its items go back to owed. The payout stays in the list, crossed out. */
export async function voidPayout(payoutId: string) {
  return asResult(async () => {
    const me = await requireOwner();
    await db.update(s.finPayouts).set({ voidedAt: new Date(), voidedBy: me }).where(and(eq(s.finPayouts.id, payoutId), isNull(s.finPayouts.voidedAt)));
    await db.update(s.finLines).set({ payoutId: null, paidAmount: null }).where(eq(s.finLines.payoutId, payoutId));
    await db.update(s.finAdjustments).set({ payoutId: null }).where(eq(s.finAdjustments.payoutId, payoutId));
    await db.update(s.finBankTxns).set({ payoutId: null }).where(eq(s.finBankTxns.payoutId, payoutId));
    done();
  });
}

/** Something owed to (+) or by (−) an artist that isn't a Shopify sale: a deposit to give back, a cash sale, a correction. */
export async function addAdjustment(input: { artistId: string; amount: number; dueOn: string; label: string }) {
  return asResult(async () => {
    const me = await requireOwner();
    if (!input.artistId) throw new Error("Pick the artist.");
    if (!Number.isFinite(input.amount) || input.amount === 0) throw new Error("Enter an amount.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueOn)) throw new Error("Pick the date it's due.");
    if (!input.label.trim()) throw new Error("Say what it's for.");
    await db.insert(s.finAdjustments).values({ id: newId("adj"), artistId: input.artistId, amount: money(input.amount), dueOn: input.dueOn, label: input.label.trim(), createdBy: me });
    done();
  });
}

export async function deleteAdjustment(id: string) {
  return asResult(async () => {
    await requireOwner();
    await db.update(s.finAdjustments).set({ deletedAt: new Date() }).where(and(eq(s.finAdjustments.id, id), isNull(s.finAdjustments.payoutId)));
    done();
  });
}

export async function saveTakeoverTerms(input: { showId: string; fee: number; deposit: number; commissionPct: number; note: string; opensOn: string; closesOn: string }) {
  return asResult(async () => {
    await requireOwner();
    if (!(input.fee >= 0) || !(input.deposit >= 0)) throw new Error("Fee and deposit can't be negative.");
    if (!(input.commissionPct >= 0 && input.commissionPct <= 100)) throw new Error("Commission must be between 0 and 100%.");
    const date = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    if (date(input.opensOn) && date(input.closesOn) && input.closesOn < input.opensOn) throw new Error("The closing date is before the opening date.");
    // The show's own dates (same as Show settings): they decide which sales count as takeover sales.
    await db.update(s.shows).set({ opensOn: date(input.opensOn), closesOn: date(input.closesOn) }).where(eq(s.shows.id, input.showId));
    const values = { fee: money(input.fee), deposit: money(input.deposit), commissionPct: String(input.commissionPct), note: input.note.trim() || null, updatedAt: new Date() };
    await db.insert(s.finTakeoverTerms).values({ showId: input.showId, ...values }).onConflictDoUpdate({ target: s.finTakeoverTerms.showId, set: values });
    done();
  });
}

/** A sale that didn't go through Shopify (cash, Zelle, check, a custom piece). It lands in Sales and payouts like any other line. */
export async function addManualSale(input: { artistId: string; title: string; price: number; date: string; method: string; kind: "sale" | "deposit"; sharePct: number | null; note: string }) {
  return asResult(async () => {
    await requireOwner();
    const title = input.title.trim();
    if (!input.artistId) throw new Error("Pick the artist.");
    if (!title) throw new Error("Write what was sold.");
    if (!(input.price > 0)) throw new Error("Enter the price before tax.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("Pick the date of the sale.");
    if (input.sharePct != null && !(input.sharePct >= 0 && input.sharePct <= 100)) throw new Error("The share must be between 0 and 100%.");
    const orderId = newId("manual");
    const price = money(input.price);
    await db.insert(s.finOrders).values({
      id: orderId,
      name: "By hand",
      // Noon in Miami, so the day never shifts.
      createdAt: new Date(`${input.date}T12:00:00-05:00`),
      source: "manual",
      financialStatus: "PAID",
      gateways: [input.method.trim() || "Other"],
      subtotal: price,
      total: price,
    });
    await db.insert(s.finLines).values({
      id: `${orderId}_line`,
      orderId,
      title,
      quantity: 1,
      currentQuantity: 1,
      netPrice: price,
      listPrice: price,
      kind: input.kind,
      artistId: input.artistId,
      matchedBy: "manual",
      sharePct: input.sharePct == null ? null : String(input.sharePct),
      note: input.note.trim() || null,
    });
    done();
  });
}

/** Removes a sale that was added by hand (never a Shopify one). */
export async function deleteManualSale(lineId: string) {
  return asResult(async () => {
    await requireOwner();
    const [line] = await db.select({ orderId: s.finLines.orderId, payoutId: s.finLines.payoutId }).from(s.finLines).where(eq(s.finLines.id, lineId));
    if (!line || !line.orderId.startsWith("manual_")) throw new Error("Only sales added by hand can be removed.");
    if (line.payoutId) throw new Error("This sale is already paid. Undo the payout first.");
    await db.delete(s.finOrders).where(eq(s.finOrders.id, line.orderId));
    done();
  });
}
