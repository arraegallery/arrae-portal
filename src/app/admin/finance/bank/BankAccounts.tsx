"use client";

import Script from "next/script";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { usd } from "@/lib/finance/format";
import { addUploadAccount, checkTellerSetup, connectBankWithSimplefin, connectTeller, flipAccountSigns, hideAccount, refreshBanks, uploadStatement } from "./actions";

type Account = {
  id: string;
  name: string;
  institution: string | null;
  mask: string | null;
  kind: string | null;
  source: string;
  balance: number | null;
  lastSyncAt: string | null;
  lastError: string | null;
  flipSign: boolean;
  balanceDate?: string | null;
  available?: number | null;
  pending?: number;
};

type TellerConnectApi = { setup: (o: Record<string, unknown>) => { open: () => void } };
declare global {
  interface Window {
    TellerConnect?: TellerConnectApi;
  }
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never";

export function BankAccounts({ accounts, teller, tellerMissing }: { accounts: Account[]; teller: { applicationId: string; environment: string } | null; tellerMissing: string[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [script, setScript] = useState<"loading" | "ready" | "blocked">("loading");
  const [check, setCheck] = useState<{ ok: boolean; text: string }[] | null>(null);
  const show = (ok: boolean, text: string) => setMsg({ ok, text });

  function openTeller(enrollmentId?: string) {
    if (!teller) return;
    if (script === "blocked" || (script === "ready" && !window.TellerConnect))
      return show(false, "This browser blocked Teller's sign-in window. In Safari: Settings → Privacy → untick \"Prevent cross-site tracking\", then reload. Or turn off any ad blocker for this site, or use Chrome.");
    if (!window.TellerConnect) return show(false, "Teller is still loading. Try again in a few seconds.");
    setMsg(null);
    const tc = window.TellerConnect.setup({
      applicationId: teller.applicationId,
      environment: teller.environment,
      products: ["transactions", "balance"],
      selectAccount: "multiple",
      ...(enrollmentId ? { enrollmentId } : {}),
      onSuccess: async (enrollment: { accessToken: string; enrollment: { id: string } }) => {
        setBusy("teller");
        show(true, "Linked. Copying the last 90 days of transactions…");
        const r = await connectTeller(enrollment.accessToken, enrollment.enrollment.id);
        setBusy(null);
        if (!r.ok) return show(false, r.error);
        show(true, `Linked ${r.value.accounts} account${r.value.accounts === 1 ? "" : "s"}.`);
        router.refresh();
      },
      onFailure: (f: { type?: string; code?: string; message?: string }) => {
        show(false, `Teller stopped: ${f.message || f.code || f.type || "unknown error"}. Press "Check Teller setup" below and send Claude what it says.`);
      },
      onExit: () => {
        setMsg((m) => m ?? { ok: false, text: "The Teller window was closed before Chase was linked. Press Connect Chase to try again." });
      },
    });
    tc.open();
  }

  async function runCheck() {
    setBusy("check");
    const r = await checkTellerSetup();
    setBusy(null);
    if (!r.ok) return show(false, r.error);
    setCheck(r.value.lines);
  }

  async function refresh(id?: string) {
    setBusy(id ?? "all");
    const r = await refreshBanks(id);
    setBusy(null);
    if (!r.ok) return show(false, r.error);
    show(true, r.value.added ? `${r.value.added} new transaction${r.value.added === 1 ? "" : "s"} from the bank.` : "Nothing new from the bank yet. SimpleFIN checks Chase about once a day, so today's activity can show up tomorrow.");
    router.refresh();
  }

  async function addAccount() {
    const r = await addUploadAccount(newName);
    if (!r.ok) return show(false, r.error);
    setNewName("");
    router.refresh();
  }

  const tellerAccounts = accounts.filter((a) => a.source === "teller");
  const linkedAccounts = accounts.filter((a) => a.source === "teller" || a.source === "simplefin");
  const simplefinAccounts = accounts.filter((a) => a.source === "simplefin");

  return (
    <section className="space-y-3">
      {teller && <Script src="https://cdn.teller.io/connect/connect.js" strategy="afterInteractive" onReady={() => setScript("ready")} onError={() => setScript("blocked")} />}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-2xl">Bank &amp; cards</h2>
        <div className="ml-auto flex flex-wrap gap-2">
          {teller && (
            <button onClick={() => openTeller()} disabled={!!busy} className="rounded-full bg-ink px-4 py-1.5 text-sm text-white disabled:opacity-40">
              {tellerAccounts.length ? "Link another account" : "Connect Chase"}
            </button>
          )}
          {teller && (
            <button onClick={runCheck} disabled={!!busy} className="rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line hover:bg-paper disabled:opacity-40">
              {busy === "check" ? "Checking…" : "Check Teller setup"}
            </button>
          )}
          {linkedAccounts.length > 0 && (
            <button onClick={() => refresh()} disabled={!!busy} className="rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line hover:bg-paper disabled:opacity-40">
              {busy === "all" ? "Checking the bank…" : "Refresh from bank"}
            </button>
          )}
        </div>
      </div>

      {check && (
        <ul className="space-y-1 rounded-xl bg-white p-3 text-sm ring-1 ring-line">
          {check.map((l, i) => (
            <li key={i} className={l.ok ? "text-emerald-800" : "text-rose-800"}>
              {l.ok ? "✓" : "✗"} {l.text}
            </li>
          ))}
          {script === "blocked" && <li className="text-rose-800">✗ This browser blocked Teller&rsquo;s window script (cdn.teller.io). Turn off tracking protection or ad blockers for this site, or use Chrome.</li>}
          {script === "ready" && <li className="text-emerald-800">✓ Teller&rsquo;s sign-in window loaded in this browser.</li>}
        </ul>
      )}
      {msg && <p className={`rounded-xl p-3 text-sm ring-1 ${msg.ok ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-rose-50 text-rose-900 ring-rose-200"}`}>{msg.text}</p>}

      {accounts.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {accounts.map((a) => (
            <AccountCard key={a.id} a={a} busy={busy} onRefresh={() => refresh(a.id)} onReconnect={() => openTeller()} onMsg={show} />
          ))}
        </div>
      )}

      <SimplefinSetup linked={simplefinAccounts.length > 0} onDone={(text) => { show(true, text); router.refresh(); }} onError={(text) => show(false, text)} />

      <details className="rounded-2xl bg-white p-4 text-sm ring-1 ring-line" open={accounts.length === 0 && !teller}>
        <summary className="cursor-pointer font-medium">Upload a statement instead (any bank or card)</summary>
        <div className="mt-3 space-y-2 text-muted">
          <p>For an account that isn&rsquo;t linked. In Chase: open the account → the download arrow (Download account activity) → File type: CSV → pick dates → Download. Then upload it on the account below.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">
              New account name
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Chase Ink card" className="mt-1 block w-56 rounded-lg bg-white px-3 py-1.5 text-sm text-ink ring-1 ring-line" />
            </label>
            <button onClick={addAccount} className="rounded-full bg-white px-4 py-1.5 text-ink ring-1 ring-line hover:bg-paper">
              Add account
            </button>
          </div>
        </div>
      </details>
    </section>
  );
}

function AccountCard({ a, busy, onRefresh, onReconnect, onMsg }: { a: Account; busy: string | null; onRefresh: () => void; onReconnect: () => void; onMsg: (ok: boolean, t: string) => void }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function upload(f: File) {
    setUploading(true);
    const text = await f.text();
    const r = await uploadStatement(a.id, text, false);
    setUploading(false);
    if (file.current) file.current.value = "";
    if (!r.ok) return onMsg(false, r.error);
    onMsg(true, `${f.name}: ${r.value.added} new, ${r.value.total - r.value.added} already here${r.value.skipped ? `, ${r.value.skipped} lines skipped` : ""}.`);
    router.refresh();
  }

  async function flip() {
    if (!confirm(`Flip money in and money out for every ${a.name} transaction? Use this only if deposits show as money out.`)) return;
    const r = await flipAccountSigns(a.id);
    if (!r.ok) return onMsg(false, r.error);
    router.refresh();
  }

  async function remove() {
    if (!confirm(`Stop using ${a.name}? Its transactions stay in the summary history, but it won't refresh any more.`)) return;
    const r = await hideAccount(a.id, true);
    if (!r.ok) return onMsg(false, r.error);
    router.refresh();
  }

  return (
    <div className="rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-medium">
          {a.name}
          {a.mask && <span className="text-muted"> ··{a.mask}</span>}
        </p>
        {a.balance != null && <p className="font-display text-lg">{usd(a.balance)}</p>}
      </div>
      <p className="text-xs text-muted">
        {a.source === "teller" || a.source === "simplefin" ? `${a.institution ?? "Bank"} · linked` : "Statement uploads"} · checked {when(a.lastSyncAt)}
      </p>
      {a.source === "simplefin" && (
        <p className="mt-1 text-xs text-muted">
          {a.balanceDate ? `Balance as Chase reported it on ${when(a.balanceDate)}` : "Chase hasn't said when this balance is from"}
          {a.available != null && a.available !== a.balance && ` · available ${usd(a.available)}`}
          {a.pending ? ` · ${a.pending} pending` : ""}. SimpleFIN gets new data from Chase about once a day, so the newest day or two can lag behind the Chase app.
        </p>
      )}
      {a.lastError && (
        <p className="mt-2 rounded-lg bg-rose-50 p-2 text-xs text-rose-900">
          {a.lastError}{" "}
          {a.source === "teller" && (
            <button onClick={onReconnect} className="underline">
              Reconnect
            </button>
          )}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        {a.source === "teller" || a.source === "simplefin" ? (
          <button onClick={onRefresh} disabled={!!busy} className="rounded-full bg-paper px-3 py-1 ring-1 ring-line disabled:opacity-40">
            {busy === a.id ? "Checking…" : "Refresh"}
          </button>
        ) : (
          <>
            <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <button onClick={() => file.current?.click()} disabled={uploading} className="rounded-full bg-ink px-3 py-1 text-white disabled:opacity-40">
              {uploading ? "Reading…" : "Upload statement (CSV)"}
            </button>
          </>
        )}
        <button onClick={flip} className="rounded-full px-2 py-1 text-muted underline">
          Deposits look backwards?
        </button>
        <button onClick={remove} className="rounded-full px-2 py-1 text-muted underline">
          Remove
        </button>
      </div>
    </div>
  );
}

function SimplefinSetup({ linked, onDone, onError }: { linked: boolean; onDone: (t: string) => void; onError: (t: string) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true);
    const r = await connectBankWithSimplefin(token);
    setBusy(false);
    if (!r.ok) return onError(r.error);
    setToken("");
    onDone(`Linked ${r.value.accounts} account${r.value.accounts === 1 ? "" : "s"} and brought in ${r.value.added} transactions from the last 90 days.${r.value.problems.length ? ` SimpleFIN also says: ${r.value.problems[0]}` : ""}`);
  }
  return (
    <details className="rounded-2xl bg-white p-5 text-sm ring-1 ring-line" open={!linked}>
      <summary className="cursor-pointer font-medium">{linked ? "Link another bank or card" : "Link Chase automatically (one time, about 10 minutes)"}</summary>
      <p className="mt-2 text-muted">
        SimpleFIN Bridge connects the portal to Chase read-only. It can see transactions and balances, it can never move money, and your Chase password never touches the portal. It costs $15 a year
        (or $1.50 a month), paid to SimpleFIN. New transactions come in every morning, or when you press Refresh from bank.
      </p>
      <ol className="mt-3 list-decimal space-y-2 pl-5">
        <li>
          Open{" "}
          <a href="https://bridge.simplefin.org/simplefin/create" target="_blank" rel="noreferrer" className="underline">
            bridge.simplefin.org
          </a>{" "}
          and click <span className="font-medium">Get started</span>. Sign up with hello@arraegallery.com and pay the $15 a year.
        </li>
        <li>
          In SimpleFIN, add a bank: search <span className="font-medium">Chase Bank</span> and sign in to Chase in the window that opens. Approve it in the Chase app if Chase asks.
        </li>
        <li>
          Still in SimpleFIN, create a <span className="font-medium">Setup Token</span> for a new app (name it ARRAE portal) and copy it. It&rsquo;s one long line of letters and numbers.
        </li>
        <li>Paste it here and click Connect. That&rsquo;s it.</li>
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Paste the Setup Token from SimpleFIN"
          className="min-w-72 flex-1 rounded-lg bg-white px-3 py-1.5 font-mono text-xs text-ink ring-1 ring-line"
        />
        <button onClick={connect} disabled={busy || !token.trim()} className="rounded-full bg-ink px-4 py-1.5 text-sm text-white disabled:opacity-40">
          {busy ? "Connecting…" : "Connect"}
        </button>
      </div>
    </details>
  );
}
