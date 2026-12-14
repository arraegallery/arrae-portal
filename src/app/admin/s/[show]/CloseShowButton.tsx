"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setShowClosed } from "../../actions";

/** Marks a show as over, so it leaves "Shows in motion" on Home. Reversible. */
export function CloseShowButton({ showId, closed }: { showId: string; closed: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = () =>
    start(async () => {
      setError(null);
      try {
        await setShowClosed(showId, !closed);
        router.refresh();
      } catch (e) {
        setError((e as Error).message);
      }
    });
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={run}
        disabled={pending}
        className="rounded-full bg-white px-2.5 py-0.5 text-[11px] text-ink/70 ring-1 ring-black/10 transition hover:text-ink disabled:opacity-50"
        title={closed ? "Put this show back in Shows in motion" : "This show is over: take it off Shows in motion"}
      >
        {pending ? "Saving…" : closed ? "Reopen show" : "Mark as closed"}
      </button>
      {error && <span className="text-[11px] text-red-700">{error}</span>}
    </span>
  );
}
