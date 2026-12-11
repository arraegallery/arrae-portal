"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { STAGES, type ShowFacts, type StageKey, stageCount } from "@/lib/stages";

/** The show's six steps as tabs. The step the show is on now gets a dot. */
export function StageTabs({ showId, current, facts }: { showId: string; current: StageKey; facts: ShowFacts }) {
  const path = usePathname();
  const active = STAGES.find((st) => path.startsWith(`/admin/s/${showId}/${st.key}`))?.key ?? current;
  const nowIndex = STAGES.findIndex((st) => st.key === current);
  const onRef = useRef<HTMLAnchorElement>(null);
  // On a phone the tabs scroll sideways: keep the open step in view.
  useEffect(() => {
    onRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [active]);
  return (
    <nav aria-label="Show steps" className="-mx-2 mt-6 overflow-x-auto px-2">
      <ol className="flex min-w-max gap-1 rounded-full bg-ink/[0.04] p-1">
        {STAGES.map((st, i) => {
          const on = st.key === active;
          const done = i < nowIndex;
          const n = stageCount(st.key, facts);
          return (
            <li key={st.key} className="flex-1">
              <Link
                href={`/admin/s/${showId}/${st.key}`}
                ref={on ? onRef : undefined}
                title={st.hint}
                aria-current={on ? "page" : undefined}
                className={`flex items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 transition ${on ? "bg-white shadow-sm" : "text-ink/60 hover:bg-white/60 hover:text-ink"}`}
              >
                <span
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${
                    st.key === current ? "bg-coral/25 text-coral-deep ring-1 ring-coral/30" : done ? "bg-ink text-white" : "bg-white text-muted ring-1 ring-black/5"
                  }`}
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className="flex flex-col leading-tight">
                  <span className={`whitespace-nowrap text-sm ${on ? "font-medium text-ink" : ""}`}>
                    {st.label}
                    {st.key === current && <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wider text-coral-deep">now</span>}
                  </span>
                  <span className="whitespace-nowrap text-[11px] text-muted">{n ?? "\u00a0"}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      <StageGuide showId={showId} active={active} current={current} />
    </nav>
  );
}

/** One plain line under the tabs: what this step is for, and where to go next. */
function StageGuide({ showId, active, current }: { showId: string; active: StageKey; current: StageKey }) {
  const i = STAGES.findIndex((st) => st.key === active);
  const st = STAGES[i];
  const next = STAGES[i + 1];
  const now = STAGES.find((x) => x.key === current)!;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 pt-3 text-sm text-muted">
      <span>
        <b className="font-medium text-ink">Step {i + 1}:</b> {st.hint}.
      </span>
      {active === "review" && (
        <Link href={`/admin/review/${showId}/new`} className="underline hover:text-ink">
          First-time applicants, one at a time
        </Link>
      )}
      {active !== current && (
        <Link href={`/admin/s/${showId}/${current}`} className="underline hover:text-ink">
          This show is on step {STAGES.indexOf(now) + 1}, {now.label} →
        </Link>
      )}
      {active === current && next && (
        <Link href={`/admin/s/${showId}/${next.key}`} className="ml-auto rounded-full bg-ink px-4 py-1.5 text-white transition hover:bg-ink/85">
          Next step: {next.label} →
        </Link>
      )}
    </p>
  );
}

/** Switch to another show, staying on the same step. */
export function ShowSwitcher({ current, shows }: { current: string; shows: { id: string; name: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  const step = path.split("/")[4] ?? "";
  return (
    <select
      value={current}
      onChange={(e) => router.push(`/admin/s/${e.target.value}${step ? `/${step}` : ""}`)}
      aria-label="Choose a show"
      className="max-w-72 rounded-full bg-white px-4 py-2 text-sm shadow-sm ring-1 ring-black/5"
    >
      {shows.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}
