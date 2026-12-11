"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { day, sourceLabel, usd } from "@/lib/finance/format";
import { deleteManualSale, setLineAmount, setLineMatch } from "../actions";

export type SaleView = {
  id: string;
  date: string;
  orderName: string;
  source: string | null;
  gateways: string[];
  cancelled: boolean;
  title: string;
  vendor: string | null;
  workTitle: string | null;
  quantity: number;
  currentQuantity: number;
  kind: string;
  artistId: string | null;
  artistName: string | null;
  suggestedArtistId: string | null;
  matchedBy: string | null;
  sharePct: number | null;
  amountOverride: number | null;
  note: string | null;
  net: number;
  artistAmount: number;
  rule: string;
  dueOn: string;
  status: "paid" | "due" | "upcoming" | "none" | "unmatched";
};

const KIND_LABEL: Record<string, string> = { sale: "Artist sale", deposit: "Custom-work deposit", arrae: "ARRAE's own", ignore: "Not a sale (shipping, fee…)" };
const field = "rounded-lg bg-white px-2 py-1 text-sm ring-1 ring-line";

export function SalesTable({ rows, artists }: { rows: SaleView[]; artists: { id: string; name: string }[] }) {
  if (!rows.length) return <p className="rounded-2xl bg-white p-5 text-sm text-muted ring-1 ring-line">Nothing here.</p>;
  return (
    <section className="divide-y divide-line overflow-hidden rounded-2xl bg-white ring-1 ring-line">
      {rows.map((r) => (
        <SaleRow key={r.id} r={r} artists={artists} />
      ))}
    </section>
  );
}

function StatusPill({ r }: { r: SaleView }) {
  const map = {
    paid: ["Paid", "bg-emerald-50 text-emerald-800 ring-emerald-200"],
    due: ["Due now", "bg-amber-50 text-amber-900 ring-amber-200"],
    upcoming: [`Due ${day(r.dueOn)}`, "bg-paper text-ink ring-line"],
    none: ["—", "bg-paper text-muted ring-line"],
    unmatched: ["Needs an artist", "bg-rose-50 text-rose-800 ring-rose-200"],
  } as const;
  const [label, cls] = map[r.status];
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs ring-1 ${cls}`}>{label}</span>;
}

function SaleRow({ r, artists }: { r: SaleView; artists: { id: string; name: string }[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(r.status === "unmatched");
  const [artistId, setArtistId] = useState(r.artistId ?? r.suggestedArtistId ?? "");
  const [kind, setKind] = useState(r.kind);
  const [remember, setRemember] = useState(true);
  const [share, setShare] = useState(r.sharePct == null ? "" : String(r.sharePct));
  const [fixed, setFixed] = useState(r.amountOverride == null ? "" : String(r.amountOverride));
  const [note, setNote] = useState(r.note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const paid = r.status === "paid";
  const needsArtist = kind === "sale" || kind === "deposit";

  async function saveMatch() {
    if (needsArtist && !artistId) return setMsg("Pick the artist, or choose ARRAE's own / Not a sale.");
    setBusy(true);
    setMsg("");
    const res = await setLineMatch(r.id, needsArtist ? artistId : null, kind, remember);
    setBusy(false);
    if (!res.ok) return setMsg(res.error);
    if (res.value.others) setMsg(`Saved, and ${res.value.others} other line${res.value.others === 1 ? "" : "s"} with the same title too.`);
    setEditing(false);
    router.refresh();
  }

  async function saveAmount() {
    const pct = share.trim() === "" ? null : Number(share);
    const amt = fixed.trim() === "" ? null : Number(fixed.replace(/[$,]/g, ""));
    if ((pct != null && !Number.isFinite(pct)) || (amt != null && !Number.isFinite(amt))) return setMsg("Use numbers only.");
    setBusy(true);
    setMsg("");
    const res = await setLineAmount(r.id, pct, amt, note);
    setBusy(false);
    if (!res.ok) return setMsg(res.error);
    setEditing(false);
    router.refresh();
  }

  async function remove() {
    if (!confirm(`Remove "${r.title}"? This only removes it from the portal.`)) return;
    setBusy(true);
    const res = await deleteManualSale(r.id);
    setBusy(false);
    if (!res.ok) return setMsg(res.error);
    router.refresh();
  }

  const suggested = !r.artistId && r.suggestedArtistId ? artists.find((a) => a.id === r.suggestedArtistId)?.name : null;

  return (
    <div className={`px-4 py-3 text-sm ${r.cancelled ? "opacity-60" : ""}`}>
      <div className="grid grid-cols-[6.5rem_1fr_13rem_6rem_6.5rem_10.5rem] items-center gap-3 max-lg:grid-cols-2">
        <div className="text-xs text-muted">
          {day(r.date)}
          <span className="block">
            {r.orderName} · {sourceLabel(r.source, r.gateways)}
          </span>
        </div>
        <div>
          <span className="font-medium">{r.title}</span>
          {r.quantity > 1 && <span className="text-muted"> × {r.quantity}</span>}
          {r.currentQuantity < r.quantity && <span className="ml-1 text-xs text-rose-700">({r.quantity - r.currentQuantity} refunded)</span>}
          {r.cancelled && <span className="ml-1 text-xs text-rose-700">(order cancelled)</span>}
          <span className="block text-xs text-muted">
            {r.source === "manual" ? (r.note ?? "Added by hand") : r.vendor ? `Vendor: ${r.vendor}` : "No vendor on Shopify"}
            {r.workTitle && r.workTitle !== r.title ? ` · Work: ${r.workTitle}` : ""}
          </span>
        </div>
        <div>
          {r.artistName ? <span>{r.artistName}</span> : <span className="text-muted">{KIND_LABEL[r.kind] && r.kind !== "sale" ? KIND_LABEL[r.kind] : "No artist yet"}</span>}
          <span className="block text-xs text-muted">{r.rule}</span>
        </div>
        <div className="text-right">
          {usd(r.net)}
          <span className="block text-xs text-muted">sale</span>
        </div>
        <div className="text-right">
          {r.artistAmount ? usd(r.artistAmount) : "—"}
          <span className="block text-xs text-muted">to artist</span>
        </div>
        <div className="flex items-center justify-end gap-2">
          <StatusPill r={r} />
          {!paid && (
            <button onClick={() => setEditing(!editing)} className="text-xs text-muted underline">
              {editing ? "Close" : "Edit"}
            </button>
          )}
        </div>
      </div>

      {editing && !paid && (
        <div className="mt-3 space-y-3 rounded-xl bg-paper p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted">
              This line is
              <select value={kind} onChange={(e) => setKind(e.target.value)} className={`mt-1 block ${field}`}>
                {Object.entries(KIND_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            {needsArtist && (
              <label className="text-xs text-muted">
                Artist {suggested && artistId === r.suggestedArtistId && <span className="text-emerald-700">(suggested from the title)</span>}
                <select value={artistId} onChange={(e) => setArtistId(e.target.value)} className={`mt-1 block w-64 ${field}`}>
                  <option value="">Pick…</option>
                  {artists.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex items-center gap-1 pb-1.5 text-xs text-muted">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember for &ldquo;{r.title}&rdquo;
            </label>
            <button onClick={saveMatch} disabled={busy} className="rounded-full bg-ink px-4 py-1.5 text-sm text-white disabled:opacity-40">
              Save
            </button>
          </div>
          {r.artistId && (
            <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
              <label className="text-xs text-muted">
                Artist&rsquo;s share %
                <input value={share} onChange={(e) => setShare(e.target.value)} placeholder={r.kind === "deposit" ? "50" : "55"} className={`mt-1 block w-20 ${field}`} />
              </label>
              <label className="text-xs text-muted">
                or a fixed amount
                <input value={fixed} onChange={(e) => setFixed(e.target.value)} placeholder="0.00" className={`mt-1 block w-28 ${field}`} />
              </label>
              <label className="flex-1 text-xs text-muted">
                Why (optional)
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Free shipping $40 taken off first" className={`mt-1 block w-full ${field}`} />
              </label>
              <button onClick={saveAmount} disabled={busy} className="rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line disabled:opacity-40">
                Save amount
              </button>
            </div>
          )}
          <p className="text-xs text-muted">Leave share and amount empty to use the usual rule (55%, 50% of a deposit, or the takeover terms).</p>
          {r.source === "manual" && (
            <button onClick={remove} disabled={busy} className="text-xs text-rose-700 underline disabled:opacity-40">
              Remove this sale (added by hand)
            </button>
          )}
        </div>
      )}
      {msg && <p className={`mt-2 text-xs ${msg.startsWith("Saved") ? "text-emerald-700" : "text-rose-700"}`}>{msg}</p>}
    </div>
  );
}
