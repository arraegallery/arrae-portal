"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { clearBatch, copyBatch, type BatchResult } from "./actions";

const mb = (b: number) => `${(b / 1024 ** 2).toFixed(0)} MB`;

export function StorageMover() {
  const router = useRouter();
  const [busy, setBusy] = useState<"copy" | "clear" | null>(null);
  const [log, setLog] = useState<string>("");
  const [failed, setFailed] = useState<string[]>([]);

  async function run(kind: "copy" | "clear") {
    if (kind === "clear" && !confirm("Delete from Supabase every file that is already safely copied to Cloudflare? Files not yet copied stay where they are.")) return;
    setBusy(kind);
    setFailed([]);
    let after = "";
    let n = 0, skipped = 0, bytes = 0;
    const bad: string[] = [];
    for (;;) {
      let r: BatchResult;
      try {
        r = await (kind === "copy" ? copyBatch(after) : clearBatch(after));
      } catch {
        r = { ok: false, error: "The page lost touch with the server. Reload the page and press the button again; it picks up where it left off." };
      }
      if (!r.ok) {
        setLog(`Stopped: ${r.error}`);
        break;
      }
      n += r.copied;
      skipped += r.already;
      bytes += r.bytes;
      bad.push(...r.failed);
      after = r.last;
      setLog(kind === "copy" ? `Copied ${n} files (${mb(bytes)}), ${skipped} already there…` : `Removed ${n} files (${mb(bytes)}) from Supabase…`);
      if (r.done) {
        setLog(kind === "copy" ? `Done. Copied ${n} files (${mb(bytes)}); ${skipped} were already in Cloudflare.` : `Done. Removed ${n} files (${mb(bytes)}) from Supabase.`);
        break;
      }
    }
    setFailed(bad);
    setBusy(null);
    router.refresh();
  }

  return (
    <div className="mt-6 space-y-4">
      <div className="rounded-2xl bg-white p-5 ring-1 ring-line">
        <h2 className="font-medium">1. Copy files to Cloudflare</h2>
        <p className="mt-1 text-sm text-muted">Safe to run any number of times. Keep this tab open until it says Done.</p>
        <button disabled={!!busy} onClick={() => run("copy")} className="mt-3 rounded-full bg-ink px-4 py-2 text-sm text-white disabled:opacity-40">
          {busy === "copy" ? "Copying…" : "Copy files to Cloudflare"}
        </button>
      </div>
      <div className="rounded-2xl bg-white p-5 ring-1 ring-line">
        <h2 className="font-medium">2. Free up Supabase</h2>
        <p className="mt-1 text-sm text-muted">Only deletes files that are already in Cloudflare with the same size. Do this after step 1 says Done and pictures look right.</p>
        <button disabled={!!busy} onClick={() => run("clear")} className="mt-3 rounded-full bg-white px-4 py-2 text-sm ring-1 ring-line disabled:opacity-40">
          {busy === "clear" ? "Removing…" : "Remove copied files from Supabase"}
        </button>
      </div>
      {log && <p className="rounded-2xl bg-white p-4 text-sm ring-1 ring-line">{log}</p>}
      {failed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">{failed.length} files skipped (press the button again to retry)</summary>
          <ul className="mt-2 list-disc pl-5 text-xs">{failed.slice(0, 200).map((f) => <li key={f}>{f}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
