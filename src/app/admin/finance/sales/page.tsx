import Link from "next/link";
import { localDay } from "@/lib/finance/compute";
import { loadSales } from "@/lib/finance/data";
import { usd } from "@/lib/finance/format";
import { AddSale } from "./AddSale";
import { SalesTable, type SaleView } from "./SalesTable";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "unmatched", label: "Needs an artist" },
  { key: "owed", label: "Owed" },
  { key: "paid", label: "Paid" },
  { key: "other", label: "ARRAE's own & not sales" },
];

export default async function FinanceSalesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show = "all" } = await searchParams;
  const { rows, artists } = await loadSales();
  const pick = rows.filter((r) =>
    show === "unmatched" ? r.out.status === "unmatched" : show === "owed" ? r.out.status === "due" || r.out.status === "upcoming" : show === "paid" ? r.out.status === "paid" : show === "other" ? r.kind === "arrae" || r.kind === "ignore" : true,
  );
  const view: SaleView[] = pick.map((r) => ({
    id: r.id,
    date: localDay(r.orderDate),
    orderName: r.orderName,
    source: r.source,
    gateways: r.gateways,
    cancelled: r.cancelled,
    title: r.title,
    vendor: r.vendor,
    workTitle: r.workTitle,
    quantity: r.quantity,
    currentQuantity: r.currentQuantity,
    kind: r.kind,
    artistId: r.artistId,
    artistName: r.artistName,
    suggestedArtistId: r.suggestedArtistId,
    matchedBy: r.matchedBy,
    sharePct: r.sharePct,
    amountOverride: r.amountOverride,
    note: r.note,
    net: r.out.net,
    artistAmount: r.out.artistAmount,
    rule: r.out.rule,
    dueOn: r.out.dueOn,
    status: r.out.status,
  }));
  const total = pick.reduce((n, r) => n + r.out.net, 0);

  return (
    <div className="space-y-4">
      <AddSale artists={artists} />
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === "all" ? "/admin/finance/sales" : `/admin/finance/sales?show=${f.key}`}
            className={`rounded-full px-3 py-1 text-xs ring-1 ${show === f.key ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}
          >
            {f.label}
            {f.key === "unmatched" ? ` (${rows.filter((r) => r.out.status === "unmatched").length})` : ""}
          </Link>
        ))}
        <span className="ml-auto text-xs text-muted">
          {pick.length} lines · {usd(total)} before tax
        </span>
      </div>
      {rows.length === 0 ? <SetupSteps first /> : <SalesTable rows={view} artists={artists} />}
      {rows.length > 0 && <SetupSteps />}
    </div>
  );
}

function SetupSteps({ first = false }: { first?: boolean }) {
  return (
    <section id="setup" className="rounded-2xl bg-white p-5 text-sm ring-1 ring-line">
      <h2 className="font-medium">{first ? "Connect Shopify orders (one time, about 5 minutes)" : "Setup steps (if Refresh says a permission is missing)"}</h2>
      <p className="mt-1 text-muted">
        The portal&rsquo;s Shopify app can already read products. To read sales it needs three more permissions. {first && "Then press Refresh from Shopify above."}
      </p>
      <ol className="mt-3 list-decimal space-y-2 pl-5">
        <li>
          Open <span className="font-medium">dev.shopify.com</span> and sign in with the account that owns ARRAE Gallery.
        </li>
        <li>
          Click <span className="font-medium">Apps</span>, then <span className="font-medium">ARRAE Portal</span>.
        </li>
        <li>
          Click <span className="font-medium">Versions</span>, then <span className="font-medium">Create version</span>.
        </li>
        <li>
          Under <span className="font-medium">Access → Scopes</span>, click at the very end of what&rsquo;s already there and paste:
          <pre className="mt-1 whitespace-pre-wrap rounded bg-paper p-2 text-xs">,read_orders,read_all_orders,read_shopify_payments_payouts</pre>
        </li>
        <li>
          Click <span className="font-medium">Release</span>.
        </li>
        <li>
          Open Shopify admin. If a banner asks you to approve new permissions for ARRAE Portal, click <span className="font-medium">Update</span> or{" "}
          <span className="font-medium">Approve</span>.
        </li>
        <li>
          Come back here and press <span className="font-medium">Refresh from Shopify</span>. If Shopify refused <code>read_all_orders</code> in step 4, remove just that word and release again: the portal
          only needs the last 90 days.
        </li>
      </ol>
    </section>
  );
}
