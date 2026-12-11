import Link from "next/link";
import { localDay } from "@/lib/finance/compute";
import { loadBalances, loadPayouts, loadSales } from "@/lib/finance/data";
import { usd } from "@/lib/finance/format";
import { AdjustmentForm, PayoutBoard, RecentPayouts } from "./PayoutBoard";

export default async function FinancePayoutsPage() {
  const { rows, artists } = await loadSales();
  const balances = await loadBalances(rows);
  const payouts = await loadPayouts(40);
  const year = new Date().getFullYear();
  const dueNow = balances.reduce((n, b) => n + b.dueNow, 0);
  const later = balances.reduce((n, b) => n + b.later, 0);
  const paidYear = payouts.filter((p) => !p.voidedAt && p.paidOn.startsWith(String(year))).reduce((n, p) => n + p.amount, 0);
  const unmatched = rows.filter((r) => r.out.status === "unmatched").length;

  const tile = (label: string, value: string, hint?: React.ReactNode) => (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-line">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 font-display text-3xl">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        {tile("Due now", usd(dueNow), "30 days or more since the sale")}
        {tile("Coming due", usd(later), "sold in the last 30 days")}
        {tile(`Paid in ${year}`, usd(paidYear))}
        {tile(
          "Sales without an artist",
          String(unmatched),
          unmatched ? (
            <Link href="/admin/finance/sales?show=unmatched" className="underline">
              Match them
            </Link>
          ) : (
            "all matched"
          ),
        )}
      </div>
      {unmatched > 0 && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          {unmatched} sale {unmatched === 1 ? "line has" : "lines have"} no artist yet (custom sales in the gallery), so {unmatched === 1 ? "it isn't" : "they aren't"} counted below.{" "}
          <Link href="/admin/finance/sales?show=unmatched" className="underline">
            Match them on the Sales tab
          </Link>
          .
        </p>
      )}
      <PayoutBoard balances={balances} today={localDay(new Date())} />
      <AdjustmentForm artists={artists} today={localDay(new Date())} />
      <RecentPayouts payouts={payouts} />
    </div>
  );
}
