"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import type { DashboardData, DashItem } from "@/lib/dashboard";
import type { FinanceCards } from "@/lib/finance/dashboard";
import { saveDashboardLayout } from "./dashboard-actions";

type Mod = { id: string; label: string; href: string };

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const toDate = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(new Date(toDate(d).getTime() + n * 86400000));
const monthLabel = (m: string) => toDate(`${m}-01`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (d: string) => toDate(d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const shiftMonth = (m: string, n: number) => {
  const d = toDate(`${m}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return iso(d).slice(0, 7);
};

function ago(at: string) {
  const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Remembers a small per-viewer choice (like Month or List) in this browser. */
function useLocal<T extends string>(key: string, initial: T) {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try {
      const s = localStorage.getItem(key);
      if (s) setV(s as T);
    } catch {}
  }, [key]);
  const set = (x: T) => {
    setV(x);
    try {
      localStorage.setItem(key, x);
    } catch {}
  };
  return [v, set] as const;
}

export function Dashboard({
  layout: initial,
  data,
  finance = {},
  modules,
  top,
  hello = "Welcome back",
}: {
  layout: (string | null)[];
  data: DashboardData;
  finance?: FinanceCards;
  modules: Mod[];
  /** Shown above the cards: the shows and what needs you. */
  top?: React.ReactNode;
  /** The greeting, worked out on the server in gallery time ("Good morning"). */
  hello?: string;
}) {
  const [layout, setLayout] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [, start] = useTransition();
  const save = (next: (string | null)[]) => {
    setLayout(next);
    start(() => saveDashboardLayout(next));
  };
  const setSlot = (i: number, id: string | null) => save(layout.map((x, j) => (j === i ? id : x)));
  const addRow = () => save([...layout, null, null, null]);
  const lastRowEmpty = layout.length > 3 && layout.slice(-3).every((x) => !x);
  const today = new Date(`${data.today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

  return (
    <main className="mx-auto max-w-[1400px] px-4 pb-24">
      <section className="flex flex-wrap items-end justify-between gap-4 pb-8 pt-10">
        <div>
          <h1 className="font-display text-4xl leading-tight sm:text-5xl">{hello} 👋</h1>
          <p className="font-display text-2xl leading-tight text-muted sm:text-3xl">Here&rsquo;s ARRAE today, {today}.</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          {editing && lastRowEmpty && (
            <button onClick={() => save(layout.slice(0, -3))} className="rounded-full bg-white px-4 py-2 shadow-sm ring-1 ring-black/5 hover:bg-paper">
              Remove empty row
            </button>
          )}
          {editing && layout.length < 15 && (
            <button onClick={addRow} className="rounded-full bg-white px-4 py-2 shadow-sm ring-1 ring-black/5 hover:bg-paper">
              + Add a row
            </button>
          )}
          <button onClick={() => setEditing(!editing)} className={`rounded-full px-4 py-2 shadow-sm ring-1 ${editing ? "bg-ink text-white ring-ink" : "bg-white ring-black/5 hover:bg-paper"}`}>
            {editing ? "Done" : "Customize"}
          </button>
        </div>
      </section>
      {top}

      <h2 className="mb-3 px-1 text-sm font-medium text-ink/70">Your cards</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {layout.map((id, i) => {
          const mod = modules.find((m) => m.id === id);
          return (
            <Card key={i} mod={mod} editing={editing} modules={modules} onPick={(x) => setSlot(i, x)}>
              {mod?.id === "messages" && <MessagesModule inbox={data.inbox} />}
              {mod?.id === "team" && <CalendarModule items={data.team} today={data.today} storeKey="dash:team" empty="No shifts scheduled." />}
              {mod?.id === "gallery" && <CalendarModule items={data.gallery} today={data.today} storeKey="dash:gallery" empty="Nothing on the gallery calendar." />}
              {mod?.id === "activity" && <ActivityModule rows={data.activity} />}
              {mod?.id === "submissions" && <SubmissionsModule rows={data.submissions} />}
              {mod?.id === "dates" && <DatesModule rows={data.dates} today={data.today} />}
              {mod?.id === "fin-payouts" && <PayoutsModule p={finance.payouts} />}
              {mod?.id === "fin-sales" && <SalesModule p={finance.sales} />}
              {mod?.id === "fin-bank" && <BankModule p={finance.bank} />}
            </Card>
          );
        })}
      </div>
    </main>
  );
}

function Card({ mod, editing, modules, onPick, children }: { mod?: Mod; editing: boolean; modules: Mod[]; onPick: (id: string | null) => void; children: React.ReactNode }) {
  const picker = (
    <select
      value={mod?.id ?? ""}
      onChange={(e) => onPick(e.target.value || null)}
      aria-label="Card"
      className="rounded-md bg-white px-2 py-1 text-xs ring-1 ring-line"
    >
      <option value="">Empty space</option>
      {modules.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
    </select>
  );
  if (!mod)
    return (
      <section className="flex h-[420px] flex-col items-center justify-center gap-2 rounded-[1.75rem] border-2 border-dashed border-ink/10 text-sm text-muted">
        {editing ? (
          <>
            <span>Put a card here</span>
            {picker}
          </>
        ) : (
          <span className="text-xs">Space for another card. Click Customize to add one.</span>
        )}
      </section>
    );
  return (
    <section className="glass flex h-[420px] flex-col overflow-hidden rounded-[1.75rem]">
      <header className="flex items-center gap-2 px-5 pb-2 pt-4">
        {mod.href ? (
          <Link href={mod.href} className="font-display text-2xl hover:text-ink/70">
            {mod.label}
          </Link>
        ) : (
          <h2 className="font-display text-2xl">{mod.label}</h2>
        )}
        <span className="ml-auto">{editing ? picker : mod.href ? <Link href={mod.href} aria-label={`Open ${mod.label}`} className="grid h-8 w-8 place-items-center rounded-full bg-white text-sm ring-1 ring-black/5 transition hover:rotate-[-45deg]">→</Link> : null}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">{children}</div>
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-10 text-center text-sm text-muted">{children}</p>;
}

function MessagesModule({ inbox }: { inbox: DashboardData["inbox"] }) {
  if (!inbox.length) return <Empty>No messages yet.</Empty>;
  return (
    <ul className="space-y-0.5 px-1">
      {inbox.map((c) => (
        <li key={c.artistId}>
          <Link href={c.href} className="flex gap-3 px-4 py-2.5 hover:bg-white/80 rounded-2xl">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-mist text-xs font-medium">
              {c.name
                .split(/\s+/)
                .slice(0, 2)
                .map((w) => w[0])
                .join("")
                .toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className={`truncate text-sm ${c.unread ? "font-semibold" : ""}`}>{c.name}</span>
                {c.unread > 0 && <span className="rounded-full bg-coral px-1.5 text-[10px] font-semibold text-white">{c.unread}</span>}
                <span className="ml-auto shrink-0 text-xs text-muted">{ago(c.last.at)}</span>
              </span>
              <span className="block truncate text-xs text-muted">
                {c.last.sender === "artist" ? "" : "You: "}
                {c.last.body}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function CalendarModule({ items, today, storeKey, empty }: { items: DashItem[]; today: string; storeKey: string; empty: string }) {
  const [view, setView] = useLocal<"month" | "list">(`${storeKey}:view`, "month");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState(today);
  const on = (d: string) => items.filter((i) => i.date <= d && (i.end ?? i.date) >= d);
  const cells = useMemo(() => {
    const first = `${month}-01`;
    const start = addDays(first, -toDate(first).getUTCDay());
    return Array.from({ length: 42 }, (_, i) => addDays(start, i)).filter((d, i) => i < 35 || d.slice(0, 7) === month);
  }, [month]);
  const upcoming = useMemo(() => {
    const until = addDays(today, 30);
    const days: { d: string; list: DashItem[] }[] = [];
    for (let d = today; d <= until; d = addDays(d, 1)) {
      // Multi-day entries show on their first day, or today if they started earlier.
      const list = items.filter((i) => (i.date === d || (d === today && i.date < d && (i.end ?? i.date) >= d)));
      if (list.length) days.push({ d, list });
    }
    return days;
  }, [items, today]);

  const toggle = (
    <div className="flex rounded-full bg-ink/5 p-0.5 text-xs">
      {(["month", "list"] as const).map((v) => (
        <button key={v} onClick={() => setView(v)} className={`rounded-full px-2.5 py-0.5 ${view === v ? "bg-white shadow-sm" : "text-muted"}`}>
          {v === "month" ? "Month" : "List"}
        </button>
      ))}
    </div>
  );

  if (view === "list")
    return (
      <div>
        <div className="sticky top-0 flex items-center justify-between px-4 py-2">
          <span className="text-xs text-muted">Next 30 days</span>
          {toggle}
        </div>
        {!upcoming.length ? (
          <Empty>{empty}</Empty>
        ) : (
          <ul className="px-4 pb-3">
            {upcoming.map(({ d, list }) => (
              <li key={d} className="border-t border-line py-2 first:border-t-0">
                <p className={`text-xs font-medium ${d === today ? "text-red-700" : "text-muted"}`}>{d === today ? `Today · ${dayLabel(d)}` : dayLabel(d)}</p>
                <Rows list={list} />
              </li>
            ))}
          </ul>
        )}
      </div>
    );

  const picked = on(day);
  return (
    <div className="px-4 py-2">
      <div className="flex items-center gap-1">
        <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" className="rounded px-1.5 text-muted hover:bg-paper hover:text-ink">
          ‹
        </button>
        <span className="text-sm font-medium">{monthLabel(month)}</span>
        <button onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month" className="rounded px-1.5 text-muted hover:bg-paper hover:text-ink">
          ›
        </button>
        {month !== today.slice(0, 7) && (
          <button onClick={() => (setMonth(today.slice(0, 7)), setDay(today))} className="ml-1 text-xs text-muted underline">
            Today
          </button>
        )}
        <span className="ml-auto">{toggle}</span>
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-[10px] text-muted">
        {WEEKDAYS.map((w, i) => (
          <span key={i}>{w}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map((d) => {
          const list = on(d);
          const out = d.slice(0, 7) !== month;
          return (
            <button
              key={d}
              onClick={() => setDay(d)}
              className={`flex h-9 flex-col items-center justify-start rounded-full pt-0.5 text-xs ${d === day ? "bg-coral text-white" : d === today ? "bg-coral/25 text-coral-deep ring-1 ring-coral/30" : "hover:bg-white"} ${out ? "opacity-40" : ""}`}
            >
              {Number(d.slice(8))}
              <span className="mt-0.5 flex gap-0.5">
                {list.slice(0, 3).map((it, i) => (
                  <span key={i} className={`h-1.5 w-1.5 rounded-full ${it.dot}`} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 border-t border-line pt-2">
        <p className="text-xs font-medium text-muted">{day === today ? `Today · ${dayLabel(day)}` : dayLabel(day)}</p>
        {picked.length ? <Rows list={picked} /> : <p className="py-1 text-xs text-muted">Nothing this day.</p>}
      </div>
    </div>
  );
}

function Rows({ list }: { list: DashItem[] }) {
  return (
    <ul className="mt-1 space-y-1">
      {list.map((it, i) => {
        const inner = (
          <>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${it.dot}`} />
            <span className="min-w-0">
              <span className="block truncate text-sm">{it.title}</span>
              {(it.sub || it.end) && (
                <span className="block truncate text-xs text-muted">
                  {[it.sub, it.end ? `through ${dayLabel(it.end)}` : ""].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
          </>
        );
        return (
          <li key={i}>
            {it.href ? (
              <Link href={it.href} className="-mx-1 flex gap-2 rounded-xl px-1 hover:bg-white/80">
                {inner}
              </Link>
            ) : (
              <div className="flex gap-2">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ActivityModule({ rows }: { rows: DashboardData["activity"] }) {
  if (!rows.length) return <Empty>No activity yet.</Empty>;
  return (
    <ul className="space-y-0.5 px-1">
      {rows.map((r) => {
        const inner = (
          <>
            <span className="block text-sm">
              {r.artist && <span className="font-medium">{r.artist}: </span>}
              {r.body}
            </span>
            <span className="block text-xs text-muted">
              {ago(r.at)}
              {r.actor ? ` · ${r.actor === "artist" ? "by the artist" : r.actor}` : ""}
            </span>
          </>
        );
        return (
          <li key={r.id}>
            {r.href ? (
              <Link href={r.href} className="block px-4 py-2 hover:bg-white/80 rounded-2xl">
                {inner}
              </Link>
            ) : (
              <div className="px-4 py-2">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function SubmissionsModule({ rows }: { rows: DashboardData["submissions"] }) {
  if (!rows.length) return <Empty>No submissions yet.</Empty>;
  return (
    <ul className="space-y-0.5 px-1">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={r.href} className="flex gap-2 px-4 py-2 hover:bg-white/80 rounded-2xl">
            {r.unseen && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-600" title="New since you last looked" />}
            <span className="min-w-0">
              <span className="block text-sm">
                <span className="font-medium">{r.artist}</span> · {r.body}
              </span>
              <span className="block text-xs text-muted">{ago(r.at)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function DatesModule({ rows, today }: { rows: DashItem[]; today: string }) {
  if (!rows.length) return <Empty>No upcoming show dates. Add them in Show settings.</Empty>;
  return (
    <ul className="space-y-0.5 px-1">
      {rows.map((r, i) => {
        const days = Math.round((toDate(r.date).getTime() - toDate(today).getTime()) / 86400000);
        return (
          <li key={i}>
            <Link href={r.href ?? "/admin/shows"} className="flex items-center gap-3 px-4 py-2 hover:bg-white/80 rounded-2xl">
              <span className={`h-2 w-2 shrink-0 rounded-full ${r.dot}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{r.title}</span>
                <span className="block text-xs text-muted">{dayLabel(r.date)}</span>
              </span>
              <span className="shrink-0 text-xs text-muted">{days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-2xl bg-white/70 px-3 py-2 ring-1 ring-black/5">
      <p className="text-[11px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`font-display text-xl ${tone ?? ""}`}>{value}</p>
    </div>
  );
}

function PayoutsModule({ p }: { p?: FinanceCards["payouts"] }) {
  if (!p) return <Empty>Loading… reload the page if this stays.</Empty>;
  return (
    <div className="space-y-2 px-4">
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Due now" value={usd(p.dueNow)} tone={p.dueNow > 0 ? "text-coral" : ""} />
        <Stat label="Coming due" value={usd(p.later)} />
      </div>
      {!p.rows.length ? (
        <Empty>Nobody is owed anything right now.</Empty>
      ) : (
        <ul className="-mx-3 space-y-0.5">
          {p.rows.map((r) => (
            <li key={r.artistId}>
              <Link href="/admin/finance" className="flex items-center gap-3 rounded-2xl px-3 py-2 hover:bg-white/80">
                <span className={`h-2 w-2 shrink-0 rounded-full ${r.overdue ? "bg-coral" : "bg-ink/20"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{r.name}</span>
                  <span className="block text-xs text-muted">{r.overdue ? "Due now" : r.dueOn ? `Due ${dayLabel(r.dueOn)}` : ""}</span>
                </span>
                <span className="shrink-0 text-sm font-medium">{usd(r.amount)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SalesModule({ p }: { p?: FinanceCards["sales"] }) {
  if (!p) return <Empty>Loading… reload the page if this stays.</Empty>;
  return (
    <div className="space-y-2 px-4">
      <div className="grid grid-cols-2 gap-2">
        <Stat label={`${monthLabel(p.month).split(" ")[0]} so far`} value={usd(p.thisMonth)} />
        <Stat label="Last month" value={usd(p.lastMonth)} />
      </div>
      <p className="px-1 text-xs text-muted">
        {p.count} sale{p.count === 1 ? "" : "s"} this month, before tax
      </p>
      {!p.rows.length ? (
        <Empty>No sales yet. Press Refresh from Shopify on the Finance page.</Empty>
      ) : (
        <ul className="-mx-3 space-y-0.5">
          {p.rows.map((r) => (
            <li key={r.id}>
              <Link href="/admin/finance/sales" className="flex items-center gap-3 rounded-2xl px-3 py-2 hover:bg-white/80">
                <span className="w-14 shrink-0 text-xs text-muted">{toDate(r.date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{r.title}</span>
                  <span className="block truncate text-xs text-muted">{r.artist ?? "No artist yet"}</span>
                </span>
                <span className="shrink-0 text-sm">{usd(r.net)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BankModule({ p }: { p?: FinanceCards["bank"] }) {
  if (!p) return <Empty>Loading… reload the page if this stays.</Empty>;
  if (!p.accounts.length) return <Empty>No bank linked yet. Open Finance → Bank to connect Chase.</Empty>;
  return (
    <div className="space-y-2 px-4">
      <div className="grid grid-cols-2 gap-2">
        <Stat label="In this month" value={usd(p.moneyIn)} tone="text-emerald-700" />
        <Stat label="Out this month" value={usd(p.moneyOut)} />
      </div>
      <ul className="space-y-0.5 px-1 text-sm">
        {p.accounts.map((a) => (
          <li key={a.id} className="flex items-baseline justify-between gap-2">
            <span className="truncate">
              {a.name}
              {a.mask && <span className="text-muted"> ··{a.mask}</span>}
              {a.lastError && <span className="ml-1 text-xs text-rose-700">needs attention</span>}
            </span>
            <span className="shrink-0 text-right">
              <span className="block font-medium">{a.balance == null ? "" : usd(a.balance)}</span>
              {a.balanceDate && <span className="block text-[11px] text-muted">as of {new Date(a.balanceDate).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}</span>}
            </span>
          </li>
        ))}
      </ul>
      {p.unsorted > 0 && (
        <Link href="/admin/finance/bank?show=unsorted" className="block rounded-xl bg-amber-50 px-3 py-1.5 text-xs text-amber-900 ring-1 ring-amber-200">
          {p.unsorted} transaction{p.unsorted === 1 ? "" : "s"} this month need a category →
        </Link>
      )}
      <ul className="-mx-3 space-y-0.5">
        {p.rows.map((r) => (
          <li key={r.id}>
            <Link href="/admin/finance/bank" className="flex items-center gap-3 rounded-2xl px-3 py-1.5 hover:bg-white/80">
              <span className="w-14 shrink-0 text-xs text-muted">{toDate(r.date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{r.description}</span>
                <span className="block truncate text-xs text-muted">{r.pending ? "Pending at the bank" : r.category ?? "Not sorted yet"}</span>
              </span>
              <span className={`shrink-0 text-sm ${r.amount > 0 ? "text-emerald-700" : ""}`}>{r.amount > 0 ? `+${usd(r.amount)}` : usd(r.amount)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
