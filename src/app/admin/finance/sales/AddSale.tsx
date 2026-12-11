"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { addManualSale } from "../actions";

const field = "rounded-lg bg-white px-3 py-1.5 text-sm text-ink ring-1 ring-line";
const METHODS = ["Zelle", "Cash", "Check", "Card (not Shopify)", "Venmo", "PayPal", "Other"];

/** For sales that didn't go through Shopify: a custom piece, cash, Zelle, a check. */
export function AddSale({ artists }: { artists: { id: string; name: string }[] }) {
  const router = useRouter();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const [open, setOpen] = useState(false);
  const [artistId, setArtistId] = useState("");
  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState("Zelle");
  const [kind, setKind] = useState<"sale" | "deposit">("sale");
  const [share, setShare] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    const p = Number(price.replace(/[$,]/g, ""));
    const pct = share.trim() === "" ? null : Number(share);
    if (!Number.isFinite(p) || (pct != null && !Number.isFinite(pct))) return setMsg({ ok: false, text: "Use numbers only for the price and share." });
    setBusy(true);
    setMsg(null);
    const res = await addManualSale({ artistId, title, price: p, date, method, kind, sharePct: pct, note });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.error });
    setMsg({ ok: true, text: `Added "${title}". It now shows below and on Artist payouts.` });
    setTitle("");
    setPrice("");
    setShare("");
    setNote("");
    router.refresh();
  }

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="rounded-full bg-ink px-4 py-1.5 text-sm text-white">
        + Add a sale that wasn&rsquo;t on Shopify
      </button>
    );

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Add a sale that wasn&rsquo;t on Shopify</h2>
        <button onClick={() => setOpen(false)} className="text-xs text-muted underline">
          Close
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted">
          Artist
          <select value={artistId} onChange={(e) => setArtistId(e.target.value)} className={`mt-1 block w-60 ${field}`}>
            <option value="">Pick…</option>
            {artists.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-56 flex-1 text-xs text-muted">
          What was sold
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Custom portrait, 24x36" className={`mt-1 block w-full ${field}`} />
        </label>
        <label className="text-xs text-muted">
          Price before tax
          <input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" inputMode="decimal" className={`mt-1 block w-28 ${field}`} />
        </label>
        <label className="text-xs text-muted">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`mt-1 block ${field}`} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted">
          Buyer paid with
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={`mt-1 block ${field}`}>
            {METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          This is
          <select value={kind} onChange={(e) => setKind(e.target.value as "sale" | "deposit")} className={`mt-1 block ${field}`}>
            <option value="sale">A sale (artist gets 55%)</option>
            <option value="deposit">A deposit on custom work (artist gets 50% now)</option>
          </select>
        </label>
        <label className="text-xs text-muted">
          Different share %
          <input value={share} onChange={(e) => setShare(e.target.value)} placeholder={kind === "deposit" ? "50" : "55"} className={`mt-1 block w-24 ${field}`} />
        </label>
        <label className="min-w-48 flex-1 text-xs text-muted">
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Buyer, invoice, anything to remember" className={`mt-1 block w-full ${field}`} />
        </label>
        <button onClick={save} disabled={busy} className="rounded-full bg-ink px-4 py-1.5 text-sm text-white disabled:opacity-40">
          Add sale
        </button>
      </div>
      <p className="text-xs text-muted">
        The artist isn&rsquo;t marked paid. Their share goes into Artist payouts, due 30 days after the sale (a deposit share is due right away), and you mark it paid there when you send it. The price is what the buyer paid before tax, after any discount. A takeover artist&rsquo;s sale follows the takeover terms unless you type a share.
      </p>
      {msg && <p className={`text-xs ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>}
    </section>
  );
}
