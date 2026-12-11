"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { refreshFromShopify } from "./actions";

const TABS = [
  { href: "/admin/finance", label: "Artist payouts" },
  { href: "/admin/finance/sales", label: "Sales" },
  { href: "/admin/finance/bank", label: "Bank" },
  { href: "/admin/finance/summary", label: "Money in & out" },
  { href: "/admin/finance/takeovers", label: "Takeovers" },
  { href: "/admin/finance/year", label: "Year totals (W-9)" },
];

export function FinanceTabs({ lastSync }: { lastSync: string | null }) {
  const path = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function refresh() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await refreshFromShopify();
      if (r.ok) {
        setMsg({ ok: true, text: `Up to date: ${r.value.orders} orders from the last 90 days, ${r.value.newLines} new sale lines.` });
        router.refresh();
      } else setMsg({ ok: false, text: r.error });
    } catch {
      setMsg({ ok: false, text: "The page lost touch with the server. Reload the page and try again." });
    }
    setBusy(false);
  }

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={`rounded-full px-4 py-1.5 text-sm ring-1 ${path === t.href ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:bg-paper"}`}
          >
            {t.label}
          </Link>
        ))}
        <span className="ml-auto text-xs text-muted">{lastSync ? `Shopify checked ${lastSync}` : "Not copied from Shopify yet"}</span>
        <button onClick={refresh} disabled={busy} className="rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line hover:bg-paper disabled:opacity-40">
          {busy ? "Checking Shopify…" : "Refresh from Shopify"}
        </button>
      </div>
      {msg && (
        <p className={`rounded-xl p-3 text-sm ring-1 ${msg.ok ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-rose-50 text-rose-900 ring-rose-200"}`}>
          {msg.text}
          {!msg.ok && /permission|scope|access denied/i.test(msg.text) && (
            <>
              {" "}
              <Link href="/admin/finance/sales#setup" className="underline">
                See the setup steps.
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
