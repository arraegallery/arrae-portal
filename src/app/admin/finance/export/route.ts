import { NextResponse } from "next/server";
import { loadPayouts } from "@/lib/finance/data";
import { requireOwner } from "@/lib/team";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const t = v == null ? "" : String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** CSV of the payouts marked paid in one year, for the accountant. Owners only. */
export async function GET(req: Request) {
  await requireOwner();
  const year = Number(new URL(req.url).searchParams.get("year")) || new Date().getFullYear();
  const rows = (await loadPayouts(100_000)).filter((p) => !p.voidedAt && p.paidOn.startsWith(String(year)));
  const lines = [["Paid on", "Artist", "Amount", "Method", "Confirmation", "Note"].join(",")];
  for (const p of rows.sort((a, b) => a.paidOn.localeCompare(b.paidOn))) lines.push([p.paidOn, p.artistName, p.amount.toFixed(2), p.method, p.reference, p.note].map(cell).join(","));
  return new NextResponse(lines.join("\n") + "\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="arrae-payouts-${year}.csv"` },
  });
}
