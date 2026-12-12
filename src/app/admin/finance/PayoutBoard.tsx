"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ArtistBalance, PayoutRow } from "@/lib/finance/data";
import { day, usd } from "@/lib/finance/format";
import { addAdjustment, deleteAdjustment, markPaid, voidPayout } from "./actions";

const METHODS = ["Zelle", "Check", "ACH / bank transfer", "Cash", "Other"];
const field = "rounded-lg bg-white px-3 py-1.5 text-sm ring-1 ring-line";

export function PayoutBoard({ balances, today }: { balances: ArtistBalance[]; today: string }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!balances.length)
    return <p className="rounded-2xl bg-white p-5 text-sm text-muted ring-1 ring-line">Nobody is owed anything right now.</p>;
  return (
    <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-line">
      <div className="grid grid-cols-[1fr_8rem_8rem_8rem_7rem] gap-2 border-b border-line px-4 py-2 text-xs uppercase tracking-wide text-muted max-sm:hidden">
        <span>Artist</span>
        <span className="text-right">Due now</span>
        <span className="text-right">Coming due</span>
        <span className="text-right">Due date</span>
        <span />
      </div>
      {balances.map((b) => (
        <div key={b.artistId} className="border-b border-line last:border-0">
          <div className="grid grid-cols-[1fr_8rem_8rem_8rem_7rem] items-center gap-2 px-4 py-3 text-sm max-sm:grid-cols-2">
            <a href={`/admin/artists/${b.artistId}`} className="font-medium hover:underline">
              {b.name}
            </a>
            <span className={`text-right ${b.dueNow > 0 ? "font-medium" : "text-muted"}`}>{usd(b.dueNow)}</span>
            <span className="text-right text-muted">{usd(b.later)}</span>
            <span className="text-right text-muted">{b.nextDue ? day(b.nextDue) : "—"}</span>
            <button onClick={() => setOpen(open === b.artistId ? null : b.artistId)} className="justify-self-end rounded-full bg-ink px-3 py-1 text-xs text-white">
              {open === b.artistId ? "Close" : "Pay…"}
            </button>
          </div>
          {open === b.artistId && <PayPanel balance={b} today={today} onDone={() => setOpen(null)} />}
        </div>
      ))}
    </section>
  );
}

function PayPanel({ balance, today, onDone }: { balance: ArtistBalance; today: string; onDone: () => void }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(balance.items.filter((i) => i.due).map((i) => i.key)));
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState("Zelle");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = balance.items.filter((i) => picked.has(i.key)).reduce((n, i) => n + i.amount, 0);

  const toggle = (k: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  async function pay() {
    if (!confirm(`Record ${usd(total)} paid to ${balance.name} by ${method} on ${day(paidOn)}?`)) return;
    setBusy(true);
    setError("");
    const r = await markPaid({ artistId: balance.artistId, keys: [...picked], paidOn, method, reference, note });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDone();
    router.refresh();
  }

  async function removeAdj(key: string) {
    if (!confirm("Delete this adjustment?")) return;
    const r = await deleteAdjustment(key.slice(4));
    if (!r.ok) return setError(r.error);
    router.refresh();
  }

  return (
    <div className="space-y-3 bg-paper px-4 py-4 text-sm">
      <ul className="space-y-1">
        {balance.items.map((i) => (
          <li key={i.key} className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={picked.has(i.key)} onChange={() => toggle(i.key)} />
            <span className="flex-1">
              {i.label}
              <span className="block text-xs text-muted">
                {i.key.startsWith("adj:") ? "Added by hand" : `Sold ${day(i.date)}`} · {i.due ? "due now" : `due ${day(i.dueOn)}`}
                {i.key.startsWith("adj:") && (
                  <button onClick={() => removeAdj(i.key)} className="ml-2 underline">
                    delete
                  </button>
                )}
              </span>
            </span>
            <span className={i.amount < 0 ? "text-rose-700" : ""}>{usd(i.amount)}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <label className="text-xs text-muted">
          Paid on
          <input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={`mt-1 block ${field}`} />
        </label>
        <label className="text-xs text-muted">
          How
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={`mt-1 block ${field}`}>
            {METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          Confirmation # (optional)
          <input value={reference} onChange={(e) => setReference(e.target.value)} className={`mt-1 block w-40 ${field}`} />
        </label>
        <label className="flex-1 text-xs text-muted">
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} className={`mt-1 block w-full ${field}`} />
        </label>
        <button onClick={pay} disabled={busy || picked.size === 0 || total <= 0} className="rounded-full bg-ink px-4 py-2 text-sm text-white disabled:opacity-40">
          {busy ? "Saving…" : `Mark ${usd(total)} paid`}
        </button>
      </div>
      <p className="text-xs text-muted">This only records the payment. Send the Zelle from your bank as usual.</p>
      {error && <p className="text-sm text-rose-700">{error}</p>}
    </div>
  );
}

export function AdjustmentForm({ artists, today }: { artists: { id: string; name: string }[]; today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [artistId, setArtistId] = useState("");
  const [amount, setAmount] = useState("");
  const [dueOn, setDueOn] = useState(today);
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    const r = await addAdjustment({ artistId, amount: Number(amount.replace(/[$,]/g, "")), dueOn, label });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setAmount("");
    setLabel("");
    setOpen(false);
    router.refresh();
  }

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line hover:bg-paper">
        + Add something owed that isn&rsquo;t a Shopify sale
      </button>
    );
  return (
    <section className="space-y-3 rounded-2xl bg-white p-5 text-sm ring-1 ring-line">
      <h2 className="font-medium">Add something owed</h2>
      <p className="text-muted">For a cash sale outside Shopify, a deposit to give back, or a correction. Use a minus sign for money the artist owes ARRAE.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted">
          Artist
          <select value={artistId} onChange={(e) => setArtistId(e.target.value)} className={`mt-1 block w-56 ${field}`}>
            <option value="">Pick…</option>
            {artists.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          Amount
          <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="250.00" inputMode="decimal" className={`mt-1 block w-28 ${field}`} />
        </label>
        <label className="text-xs text-muted">
          Due
          <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className={`mt-1 block ${field}`} />
        </label>
        <label className="flex-1 text-xs text-muted">
          What it&rsquo;s for
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Cash sale: small print, Nov 30" className={`mt-1 block w-full ${field}`} />
        </label>
        <button onClick={save} disabled={busy} className="rounded-full bg-ink px-4 py-2 text-white disabled:opacity-40">
          Add
        </button>
        <button onClick={() => setOpen(false)} className="rounded-full px-3 py-2 text-muted">
          Cancel
        </button>
      </div>
      {error && <p className="text-rose-700">{error}</p>}
    </section>
  );
}

export function RecentPayouts({ payouts }: { payouts: PayoutRow[] }) {
  const router = useRouter();
  const [error, setError] = useState("");
  async function undo(p: PayoutRow) {
    if (!confirm(`Undo the ${usd(p.amount)} payout to ${p.artistName} on ${day(p.paidOn)}? Its sales go back to owed.`)) return;
    const r = await voidPayout(p.id);
    if (!r.ok) return setError(r.error);
    router.refresh();
  }
  if (!payouts.length) return null;
  return (
    <section className="rounded-2xl bg-white p-5 text-sm ring-1 ring-line">
      <h2 className="font-medium">Recent payouts</h2>
      {error && <p className="mt-2 text-rose-700">{error}</p>}
      <table className="mt-3 w-full">
        <tbody>
          {payouts.map((p) => (
            <tr key={p.id} className={`border-t border-line ${p.voidedAt ? "text-muted line-through" : ""}`}>
              <td className="py-2">{day(p.paidOn)}</td>
              <td>{p.artistName}</td>
              <td>
                {p.method}
                {p.reference ? ` · ${p.reference}` : ""}
                {p.note ? <span className="block text-xs text-muted">{p.note}</span> : null}
              </td>
              <td className="text-right">{usd(p.amount)}</td>
              <td className="w-16 text-right">
                {!p.voidedAt && (
                  <button onClick={() => undo(p)} className="text-xs text-muted underline">
                    Undo
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
