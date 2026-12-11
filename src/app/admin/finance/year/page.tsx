import Link from "next/link";
import { loadYearTotals, reportingThreshold } from "@/lib/finance/data";
import { usd } from "@/lib/finance/format";

export default async function FinanceYearPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const now = new Date().getFullYear();
  const year = Number((await searchParams).year) || now;
  const rows = await loadYearTotals(year);
  const limit = reportingThreshold(year);
  const over = rows.filter((r) => r.paid >= limit);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[now - 1, now, now + 1].map((y) => (
          <Link key={y} href={`/admin/finance/year?year=${y}`} className={`rounded-full px-3 py-1 text-xs ring-1 ${y === year ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
            {y}
          </Link>
        ))}
        <a href={`/admin/finance/export?year=${year}`} className="ml-auto rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line hover:bg-paper">
          Download {year} payouts (CSV)
        </a>
      </div>
      <p className="max-w-3xl text-sm text-muted">
        Everything marked paid in {year}, by artist. For payments made in {year}, a 1099-NEC is generally needed when one person is paid {usd(limit)} or more in the year, so ask
        those artists for a W-9. {over.length ? `${over.length} artist${over.length === 1 ? " is" : "s are"} at or over ${usd(limit)}.` : `Nobody is at ${usd(limit)} yet.`} Check with your
        accountant before filing.
      </p>
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-white p-5 text-sm text-muted ring-1 ring-line">No payouts recorded for {year}.</p>
      ) : (
        <table className="w-full overflow-hidden rounded-2xl bg-white text-sm ring-1 ring-line">
          <thead className="text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2">Artist</th>
              <th className="px-4 py-2 text-right">Payouts</th>
              <th className="px-4 py-2 text-right">Paid in {year}</th>
              <th className="px-4 py-2">W-9</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.artistId} className="border-t border-line">
                <td className="px-4 py-2">
                  <a href={`/admin/artists/${r.artistId}`} className="hover:underline">
                    {r.name}
                  </a>
                </td>
                <td className="px-4 py-2 text-right text-muted">{r.payouts}</td>
                <td className="px-4 py-2 text-right">{usd(r.paid)}</td>
                <td className="px-4 py-2">{r.paid >= limit ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-900 ring-1 ring-amber-200">Ask for a W-9</span> : <span className="text-xs text-muted">Under {usd(limit)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
