"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { usd } from "@/lib/finance/format";
import { addAdjustment, saveTakeoverTerms } from "../actions";

const field = "rounded-lg bg-white px-3 py-1.5 text-sm ring-1 ring-line";
const toNum = (t: string) => Number(t.replace(/[$,%\s]/g, "") || "0");

export function TakeoverTerms({
  showId,
  showName,
  initial,
  members,
  opensOn,
  closesOn,
}: {
  showId: string;
  showName: string;
  initial: { fee: number; deposit: number; commissionPct: number; note: string } | null;
  members: { id: string; name: string }[];
  opensOn: string | null;
  closesOn: string | null;
}) {
  const router = useRouter();
  const [fee, setFee] = useState(initial ? String(initial.fee) : "");
  const [deposit, setDeposit] = useState(initial ? String(initial.deposit) : "");
  const [pct, setPct] = useState(initial ? String(initial.commissionPct) : "10");
  const [note, setNote] = useState(initial?.note ?? "");
  const [opens, setOpens] = useState(opensOn ?? "");
  const [closes, setCloses] = useState(closesOn ?? "");
  const [refundTo, setRefundTo] = useState(members.length === 1 ? members[0].id : "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const r = await saveTakeoverTerms({ showId, fee: toNum(fee), deposit: toNum(deposit), commissionPct: toNum(pct), note, opensOn: opens, closesOn: closes });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: "Saved. Amounts owed are updated." } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  }

  async function refund() {
    const amount = toNum(deposit);
    const who = members.find((m) => m.id === refundTo);
    if (!who || !(amount > 0)) return setMsg({ ok: false, text: "Save a deposit amount and pick who gets it back." });
    if (!confirm(`Add ${usd(amount)} owed to ${who.name} for the ${showName} deposit? It shows on Artist payouts, ready to mark paid.`)) return;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const r = await addAdjustment({ artistId: refundTo, amount, dueOn: today, label: `Deposit back: ${showName}` });
    setMsg(r.ok ? { ok: true, text: "Added to Artist payouts." } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <div className="space-y-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted">
          Opened
          <input type="date" value={opens} onChange={(e) => setOpens(e.target.value)} className={`mt-1 block ${field}`} />
        </label>
        <label className="text-xs text-muted">
          Closed
          <input type="date" value={closes} onChange={(e) => setCloses(e.target.value)} className={`mt-1 block ${field}`} />
        </label>
        <label className="text-xs text-muted">
          Fee paid to ARRAE
          <input value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0.00" className={`mt-1 block w-28 ${field}`} />
        </label>
        <label className="text-xs text-muted">
          Deposit
          <input value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="0.00" className={`mt-1 block w-28 ${field}`} />
        </label>
        <label className="text-xs text-muted">
          ARRAE % after fee
          <input value={pct} onChange={(e) => setPct(e.target.value)} className={`mt-1 block w-20 ${field}`} />
        </label>
        <label className="flex-1 text-xs text-muted">
          Note
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Paid by the collective on Oct 30" className={`mt-1 block w-full ${field}`} />
        </label>
        <button onClick={save} disabled={busy} className="rounded-full bg-ink px-4 py-2 text-white disabled:opacity-40">
          Save terms
        </button>
      </div>
      {initial && initial.deposit > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted">
            Give the deposit back to
            <select value={refundTo} onChange={(e) => setRefundTo(e.target.value)} className={`mt-1 block w-64 ${field}`}>
              <option value="">Pick…</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <button onClick={refund} className="rounded-full bg-white px-4 py-2 ring-1 ring-line hover:bg-paper">
            Add {usd(initial.deposit)} deposit back as owed
          </button>
        </div>
      )}
      {msg && <p className={`text-xs ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>}
    </div>
  );
}
