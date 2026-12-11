"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { BankRow } from "@/lib/finance/bank-data";
import type { Categories } from "@/lib/finance/bank";
import { day, usd } from "@/lib/finance/format";
import { deleteRule, linkPayout, recordPayoutFromTxn, resortAll, setTxnCategory, updateCategories } from "./actions";

const field = "rounded-lg bg-white px-2 py-1 text-sm ring-1 ring-line";

/** Words to remember for a rule: the merchant name, without reference numbers. */
function ruleWords(r: BankRow) {
  if (r.counterparty) return r.counterparty.toLowerCase();
  // The words before the first one with a number (dates and reference codes change every time).
  const out: string[] = [];
  for (const w of r.description.toLowerCase().split(/\s+/)) {
    if (/\d/.test(w) || out.length >= 4) break;
    if (w) out.push(w);
  }
  return out.join(" ");
}

export function BankTable({ rows, categories }: { rows: BankRow[]; categories: Categories }) {
  if (!rows.length) return <p className="rounded-2xl bg-white p-5 text-sm text-muted ring-1 ring-line">No transactions here.</p>;
  return (
    <section className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line">
      {rows.map((r) => (
        <Row key={r.id} r={r} categories={categories} />
      ))}
    </section>
  );
}

function Row({ r, categories }: { r: BankRow; categories: Categories }) {
  const router = useRouter();
  const [cat, setCat] = useState(r.category ?? "");
  const [rule, setRule] = useState(false);
  const [words, setWords] = useState(ruleWords(r));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = r.amount >= 0 ? categories.in : categories.out;
  const other = r.amount >= 0 ? categories.out : categories.in;
  const dirty = cat !== (r.category ?? "") || rule;

  async function save() {
    setBusy(true);
    const res = await setTxnCategory(r.id, cat || null, rule ? words : null);
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.error });
    setRule(false);
    setMsg(res.value.others ? { ok: true, text: `Saved, and ${res.value.others} more sorted by the new rule.` } : null);
    router.refresh();
  }

  async function act() {
    if (!r.hint) return;
    setBusy(true);
    const res = r.hint.kind === "link" ? await linkPayout(r.id, r.hint.payoutId) : r.hint.kind === "record" ? await recordPayoutFromTxn(r.id, r.hint.artistId, r.hint.keys) : null;
    setBusy(false);
    if (res && !res.ok) return setMsg({ ok: false, text: res.error });
    router.refresh();
  }

  return (
    <div className={`px-4 py-2.5 text-sm ${r.status === "pending" ? "opacity-70" : ""}`}>
      <div className="grid grid-cols-[6rem_1fr_7rem_17rem] items-center gap-3 max-lg:grid-cols-2">
        <div className="text-xs text-muted">
          {day(r.postedOn)}
          {r.status === "pending" && <span className="block">pending</span>}
        </div>
        <div className="min-w-0">
          <p className="truncate" title={r.description}>
            {r.counterparty && r.counterparty.toLowerCase() !== r.description.toLowerCase() ? <span className="font-medium">{r.counterparty} · </span> : null}
            {r.description}
          </p>
          <p className="text-xs text-muted">
            {r.accountName}
            {r.categorizedBy === "rule" && " · sorted by your rule"}
            {r.categorizedBy === "auto" && " · guessed, check it"}
            {r.payoutLabel && <span className="text-emerald-700"> · {r.payoutLabel}</span>}
          </p>
        </div>
        <div className={`text-right font-medium ${r.amount >= 0 ? "text-emerald-700" : ""}`}>{r.amount >= 0 ? `+${usd(r.amount)}` : usd(r.amount)}</div>
        <div className="flex items-center gap-2">
          <select value={cat} onChange={(e) => setCat(e.target.value)} className={`w-full ${field} ${!cat ? "ring-amber-300" : ""}`}>
            <option value="">Pick a category…</option>
            <optgroup label={r.amount >= 0 ? "Money in" : "Money out"}>
              {list.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </optgroup>
            <optgroup label={r.amount >= 0 ? "Money out" : "Money in"}>
              {other.map((c) => (
                <option key={`o-${c}`}>{c}</option>
              ))}
            </optgroup>
            {cat && !list.includes(cat) && !other.includes(cat) && <option>{cat}</option>}
          </select>
          {dirty && (
            <button onClick={save} disabled={busy} className="rounded-full bg-ink px-3 py-1 text-xs text-white disabled:opacity-40">
              Save
            </button>
          )}
        </div>
      </div>
      {cat && cat !== r.category && (
        <label className="mt-2 flex flex-wrap items-center gap-2 pl-[6.75rem] text-xs text-muted max-lg:pl-0">
          <input type="checkbox" checked={rule} onChange={(e) => setRule(e.target.checked)} />
          Always use &ldquo;{cat}&rdquo; when the description has
          <input value={words} onChange={(e) => setWords(e.target.value)} className={`w-64 ${field} text-xs`} />
        </label>
      )}
      {r.hint && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-[6.75rem] text-xs max-lg:pl-0">
          <span className="text-muted">{r.hint.label}</span>
          {r.hint.kind !== "look" && (
            <button onClick={act} disabled={busy} className="rounded-full bg-emerald-700 px-3 py-1 text-white disabled:opacity-40">
              {r.hint.kind === "link" ? "Link them" : "Mark those sales paid"}
            </button>
          )}
        </div>
      )}
      {msg && <p className={`mt-1 pl-[6.75rem] text-xs max-lg:pl-0 ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>}
    </div>
  );
}

export function RulesAndCategories({ rules, categories }: { rules: { id: string; match: string; category: string }[]; categories: Categories }) {
  const router = useRouter();
  const [inText, setIn] = useState(categories.in.join("\n"));
  const [outText, setOut] = useState(categories.out.join("\n"));
  const [msg, setMsg] = useState("");

  async function saveCats() {
    const r = await updateCategories({ in: inText.split("\n"), out: outText.split("\n") });
    setMsg(r.ok ? "Categories saved." : r.error);
    if (r.ok) router.refresh();
  }
  async function resort() {
    const r = await resortAll();
    setMsg(r.ok ? `Re-sorted: ${r.value.changed} changed.` : r.error);
    if (r.ok) router.refresh();
  }
  async function remove(id: string) {
    const r = await deleteRule(id);
    if (!r.ok) return setMsg(r.error);
    router.refresh();
  }

  return (
    <details className="rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
      <summary className="cursor-pointer font-medium">Rules &amp; categories</summary>
      <div className="mt-3 grid gap-5 lg:grid-cols-[1fr_1fr_1fr]">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted">Your rules ({rules.length})</p>
          {rules.length === 0 && <p className="mt-1 text-muted">None yet. Tick &ldquo;Always use…&rdquo; when you sort a transaction.</p>}
          <ul className="mt-2 space-y-1">
            {rules.map((r) => (
              <li key={r.id} className="flex items-start gap-2">
                <span className="flex-1">
                  &ldquo;{r.match}&rdquo; → {r.category}
                </span>
                <button onClick={() => remove(r.id)} className="text-xs text-muted underline">
                  delete
                </button>
              </li>
            ))}
          </ul>
          <button onClick={resort} className="mt-3 rounded-full bg-white px-3 py-1 text-xs ring-1 ring-line hover:bg-paper">
            Re-sort everything not sorted by hand
          </button>
        </div>
        <label className="text-xs text-muted">
          Money in categories (one per line)
          <textarea value={inText} onChange={(e) => setIn(e.target.value)} rows={10} className="mt-1 block w-full rounded-lg bg-white p-2 text-sm text-ink ring-1 ring-line" />
        </label>
        <label className="text-xs text-muted">
          Money out categories (one per line)
          <textarea value={outText} onChange={(e) => setOut(e.target.value)} rows={10} className="mt-1 block w-full rounded-lg bg-white p-2 text-sm text-ink ring-1 ring-line" />
        </label>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button onClick={saveCats} className="rounded-full bg-ink px-4 py-1.5 text-white">
          Save categories
        </button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </details>
  );
}
