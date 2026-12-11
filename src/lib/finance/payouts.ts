import { and, eq, isNull } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { newId } from "@/lib/schedule";
import { cents } from "./compute";
import { loadBalances } from "./data";

/** Records a payment to one artist for the chosen owed items. Amounts are worked out here, never taken from the page. */
export async function recordPayout(me: string, input: { artistId: string; keys: string[]; paidOn: string; method: string; reference: string; note: string }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) throw new Error("Pick the date you paid.");
  const balance = (await loadBalances()).find((b) => b.artistId === input.artistId);
  const picked = balance?.items.filter((i) => input.keys.includes(i.key)) ?? [];
  if (!picked.length) throw new Error("Nothing ticked to pay (or it was already paid). Reload the page.");
  const total = cents(picked.reduce((n, i) => n + i.amount, 0));
  const id = newId("pay");
  await db.insert(s.finPayouts).values({
    id,
    artistId: input.artistId,
    amount: total.toFixed(2),
    paidOn: input.paidOn,
    method: input.method.trim() || "Zelle",
    reference: input.reference.trim() || null,
    note: input.note.trim() || null,
    createdBy: me,
  });
  for (const i of picked) {
    const at = i.key.indexOf(":");
    const [kind, key] = [i.key.slice(0, at), i.key.slice(at + 1)];
    if (kind === "line") await db.update(s.finLines).set({ payoutId: id, paidAmount: i.amount.toFixed(2) }).where(and(eq(s.finLines.id, key), isNull(s.finLines.payoutId)));
    else await db.update(s.finAdjustments).set({ payoutId: id }).where(and(eq(s.finAdjustments.id, key), isNull(s.finAdjustments.payoutId)));
  }
  return { id, total, count: picked.length };
}
