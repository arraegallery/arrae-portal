"use client";

import Script from "next/script";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { usd } from "@/lib/finance/format";
import { addUploadAccount, checkTellerSetup, connectTeller, flipAccountSigns, hideAccount, refreshBanks, uploadStatement } from "./actions";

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
    show(true, `Up to date. ${r.value.added} new transaction${r.value.added === 1 ? "" : "s"}.`);
    router.refresh();
  }

  async function addAccount() {
    const r = await addUploadAccount(newName);
    if (!r.ok) return show(false, r.error);
    setNewName("");
    router.refresh();
  }

  const tellerAccounts = accounts.filter((a) => a.source === "teller");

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
          <button onClick={runCheck} disabled={!!busy} className="rounded-full bg-white px-4 py-1.5 text-sm ring-1 ring-line hover:bg-paper disabled:opacity-40">
            {busy === "check" ? "Checking…" : "Check Teller setup"}
          </button>
          {tellerAccounts.length > 0 && (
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

      {!teller && <TellerSetup missing={tellerMissing} />}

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
        {a.source === "teller" ? `${a.institution ?? "Bank"} · linked` : "Statement uploads"} · updated {when(a.lastSyncAt)}
      </p>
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
        {a.source === "teller" ? (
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

function TellerSetup({ missing }: { missing: string[] }) {
  return (
    <section className="rounded-2xl bg-white p-5 text-sm ring-1 ring-line">
      <h3 className="font-medium">Link Chase automatically (one time, about 15 minutes, free)</h3>
      <p className="mt-1 text-muted">
        Teller connects the portal to Chase read-only: it can see transactions and balances, never move money, and your Chase password never touches the portal. Free for up to 100 linked logins.
        Missing in Vercel right now: {missing.join(", ")}.
      </p>
      <ol className="mt-3 list-decimal space-y-2 pl-5">
        <li>
          Go to <span className="font-medium">teller.io</span> and click <span className="font-medium">Sign up</span>. Use hello@arraegallery.com.
        </li>
        <li>
          In the Teller dashboard, open <span className="font-medium">Application</span>. Copy the <span className="font-medium">Application ID</span> (it starts with <code>app_</code>).
        </li>
        <li>
          Open <span className="font-medium">Certificates</span> and click <span className="font-medium">Create certificate</span>. Your computer downloads a zip with two files:{" "}
          <code>certificate.pem</code> and <code>private_key.pem</code>. Keep them private.
        </li>
        <li>
          In Vercel open the <span className="font-medium">arrae-portal</span> project → <span className="font-medium">Settings</span> → <span className="font-medium">Environment Variables</span>.
          Add three, each for all environments:
          <ul className="mt-1 list-disc pl-5">
            <li>
              <code>TELLER_APPLICATION_ID</code> = the Application ID
            </li>
            <li>
              <code>TELLER_CERTIFICATE</code> = open certificate.pem in TextEdit (or Notepad), select all, copy, paste
            </li>
            <li>
              <code>TELLER_PRIVATE_KEY</code> = the same with private_key.pem
            </li>
          </ul>
        </li>
        <li>
          In Vercel open <span className="font-medium">Deployments</span>, click the three dots on the top one → <span className="font-medium">Redeploy</span>.
        </li>
        <li>
          Come back here and click <span className="font-medium">Connect Chase</span>. Sign in to Chase in the Teller window and tick the ARRAE accounts.
        </li>
      </ol>
    </section>
  );
}
