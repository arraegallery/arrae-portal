import { lastSync } from "@/lib/finance/sync";
import { requireOwner } from "@/lib/team";
import { FinanceTabs } from "./FinanceTabs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Owner only: interns and Gallery Assistants never reach anything under /admin/finance. */
export default async function FinanceLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const sync = await lastSync();
  const when = sync
    ? new Date(sync.at).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : null;
  return (
    <main className="mx-auto max-w-6xl px-4 pb-24">
      <section className="py-6">
        <h1 className="font-display text-4xl">Finance</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Shopify sales, what each artist is owed, what you&rsquo;ve paid, and the bank. Only owners can see this. Sales and bank transactions update every morning, or press Refresh.
        </p>
        <FinanceTabs lastSync={when} />
      </section>
      {children}
    </main>
  );
}
