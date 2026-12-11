import Link from "next/link";
import { loadSummary } from "@/lib/finance/bank-data";
import { usd } from "@/lib/finance/format";

const label = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
};

export default async function FinanceSummaryPage() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 6 + i, 15)).toISOString().slice(0, 7));
  const { table, totals, categories } = await loadSummary(months);
  const year = today.slice(0, 4);

  const order = (list: string[], sign: 1 | -1) => {
    const known = list.filter((c) => table.has(c));
    const extra = [...table.keys()].filter((c) => !list.includes(c) && [...(table.get(c)?.values() ?? [])].some((v) => Math.sign(v) === sign) && !categories.in.includes(c) && !categories.out.includes(c));
    return [...known, ...extra];
  };
  const inCats = order(categories.in, 1);
  const outCats = order(categories.out, -1);

  const section = (title: string, cats: string[], sign: 1 | -1) => (
    <>
      <tr className="bg-paper text-xs uppercase tracking-wide text-muted">
        <td className="px-4 py-2" colSpan={months.length + 2}>
          {title}
        </td>
      </tr>
      {cats.map((c) => {
        const row = table.get(c)!;
        const total = months.reduce((n, m) => n + (row.get(m) ?? 0), 0);
        return (
          <tr key={c} className="border-t border-line">
            <td className={`px-4 py-1.5 ${c.startsWith("Not sorted") ? "text-amber-800" : ""}`}>
              {c.startsWith("Not sorted") ? (
                <Link href="/admin/finance/bank?show=unsorted" className="underline">
                  {c}
                </Link>
              ) : (
                c
              )}
            </td>
            {months.map((m) => (
              <td key={m} className="px-3 py-1.5 text-right tabular-nums">
                {row.get(m) ? usd(sign * row.get(m)!) : <span className="text-muted">—</span>}
              </td>
            ))}
            <td className="px-4 py-1.5 text-right font-medium tabular-nums">{usd(sign * total)}</td>
          </tr>
        );
      })}
    </>
  );

  const sum = (k: "in" | "out") => months.reduce((n, m) => n + (totals.get(m)?.[k] ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="max-w-3xl text-sm text-muted">Money in and out of the bank by category for the last six months, from the Bank tab. Transfers between your own accounts and pending items are left out.</p>
        <a href={`/admin/finance/export?bank=${year}`} className="ml-auto rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line hover:bg-paper">
          Download {year} transactions (CSV)
        </a>
      </div>
      {table.size === 0 ? (
        <p className="rounded-2xl bg-white p-5 text-sm text-muted ring-1 ring-line">
          No bank transactions yet. Link Chase or upload a statement on the <Link href="/admin/finance/bank" className="underline">Bank tab</Link>.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-line">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2 text-left">Category</th>
                {months.map((m) => (
                  <th key={m} className="px-3 py-2 text-right">
                    {label(m)}
                  </th>
                ))}
                <th className="px-4 py-2 text-right">6 months</th>
              </tr>
            </thead>
            <tbody>
              {section("Money in", inCats, 1)}
              {section("Money out", outCats, -1)}
              <tr className="border-t-2 border-ink/20 font-medium">
                <td className="px-4 py-2">Net (in − out)</td>
                {months.map((m) => {
                  const t = totals.get(m);
                  const net = (t?.in ?? 0) + (t?.out ?? 0);
                  return (
                    <td key={m} className={`px-3 py-2 text-right tabular-nums ${net < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {t ? usd(net) : "—"}
                    </td>
                  );
                })}
                <td className={`px-4 py-2 text-right tabular-nums ${sum("in") + sum("out") < 0 ? "text-rose-700" : "text-emerald-700"}`}>{usd(sum("in") + sum("out"))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
