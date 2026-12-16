import Link from "next/link";
import { loadSimplefinMeta } from "@/lib/finance/bank";
import { loadBank } from "@/lib/finance/bank-data";
import { usd } from "@/lib/finance/format";
import { tellerApplicationId, tellerConfigured, tellerEnvironment, tellerMissing } from "@/lib/finance/teller";
import { BankAccounts } from "./BankAccounts";
import { BankTable, RulesAndCategories } from "./BankTable";

const monthLabel = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
};

export default async function FinanceBankPage({ searchParams }: { searchParams: Promise<{ month?: string; account?: string; show?: string }> }) {
  const sp = await searchParams;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const from = `${month}-01`;
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const { rows, accounts, categories, rules } = await loadBank({ from, to, accountId: sp.account });
  const meta = await loadSimplefinMeta(accounts.filter((a) => a.source === "simplefin").map((a) => a.id));
  const unsorted = rows.filter((r) => !r.category);
  const shown = sp.show === "unsorted" ? unsorted : rows;
  const posted = rows.filter((r) => r.status !== "pending" && r.category !== "Transfer between accounts");
  const moneyIn = posted.filter((r) => r.amount > 0).reduce((n, r) => n + r.amount, 0);
  const moneyOut = posted.filter((r) => r.amount < 0).reduce((n, r) => n + r.amount, 0);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 15));
    return d.toISOString().slice(0, 7);
  });
  const q = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const all = { month, account: sp.account, show: sp.show, ...extra };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, v);
    return `/admin/finance/bank?${p}`;
  };

  return (
    <div className="space-y-5">
      <BankAccounts
        accounts={accounts.map((a) => ({
          id: a.id,
          name: a.name,
          institution: a.institution,
          mask: a.mask,
          kind: a.kind,
          source: a.source,
          balance: a.balance == null ? null : Number(a.balance),
          lastSyncAt: a.lastSyncAt?.toISOString() ?? null,
          lastError: a.lastError,
          flipSign: a.flipSign,
          balanceDate: meta.get(a.id)?.balanceDate ?? null,
          available: meta.get(a.id)?.available ?? null,
          pending: meta.get(a.id)?.pending ?? 0,
        }))}
        teller={tellerConfigured() ? { applicationId: tellerApplicationId(), environment: tellerEnvironment() } : null}
        tellerMissing={tellerMissing()}
      />

      {accounts.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {months.map((mo) => (
              <Link key={mo} href={q({ month: mo })} className={`rounded-full px-3 py-1 text-xs ring-1 ${mo === month ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
                {monthLabel(mo)}
              </Link>
            ))}
            <span className="mx-1 text-line">|</span>
            <Link href={q({ show: undefined })} className={`rounded-full px-3 py-1 text-xs ring-1 ${sp.show !== "unsorted" ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
              All
            </Link>
            <Link href={q({ show: "unsorted" })} className={`rounded-full px-3 py-1 text-xs ring-1 ${sp.show === "unsorted" ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
              Needs a category ({unsorted.length})
            </Link>
            {accounts.length > 1 && (
              <>
                <span className="mx-1 text-line">|</span>
                <Link href={q({ account: undefined })} className={`rounded-full px-3 py-1 text-xs ring-1 ${!sp.account ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
                  All accounts
                </Link>
                {accounts.map((a) => (
                  <Link key={a.id} href={q({ account: a.id })} className={`rounded-full px-3 py-1 text-xs ring-1 ${sp.account === a.id ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}>
                    {a.name}
                    {a.mask ? ` ··${a.mask}` : ""}
                  </Link>
                ))}
              </>
            )}
            <span className="ml-auto text-xs text-muted">
              {monthLabel(month)}: in {usd(moneyIn)} · out {usd(-moneyOut)} · not counting transfers
            </span>
          </div>
          <BankTable rows={shown} categories={categories} />
          <RulesAndCategories rules={rules.map((r) => ({ id: r.id, match: r.match, category: r.category }))} categories={categories} />
        </>
      )}
    </div>
  );
}
