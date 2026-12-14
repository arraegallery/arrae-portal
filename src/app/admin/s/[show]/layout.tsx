import Link from "next/link";
import { notFound } from "next/navigation";
import { getShows } from "@/lib/queries";
import { getShowOverview } from "@/lib/show-stage";
import { requireOwner } from "@/lib/team";
import { ShowSwitcher, StageTabs } from "./StageNav";
import { CloseShowButton } from "./CloseShowButton";

const fmt = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : null);

/** One page per show: its name and dates, then the six steps as tabs. Each step is its own page below. */
export default async function ShowLayout({ children, params }: { children: React.ReactNode; params: Promise<{ show: string }> }) {
  await requireOwner();
  const { show: id } = await params;
  const [o, shows] = await Promise.all([getShowOverview(id), getShows()]);
  if (!o) notFound();
  const { show, facts, current, past, markedClosed } = o;
  const dates = [
    show.applicationDeadline && `Submissions due ${fmt(show.applicationDeadline)}`,
    show.opensOn && `Opens ${fmt(show.opensOn)}`,
    show.closesOn && `Closes ${fmt(show.closesOn)}`,
  ].filter(Boolean);
  const kpis = [
    { label: "Applicants", value: facts.applicants },
    { label: "Works submitted", value: facts.works },
    { label: "In the show", value: facts.selected },
    { label: "Dropped off", value: facts.selected ? `${facts.received}/${facts.selected}` : 0 },
  ];
  return (
    <div>
      <header className="mx-auto max-w-[1600px] px-4 pb-4 pt-6">
        <div className="glass rounded-[2rem] p-6 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm text-muted">
                <Link href="/admin/s" className="hover:text-ink">
                  ← Shows
                </Link>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] text-ink/70 ring-1 ring-black/5">{show.type}</span>
                {show.openForSubmissions && <span className="rounded-full bg-coral/20 px-2.5 py-0.5 text-[11px] font-medium text-coral-deep ring-1 ring-coral/30">Open to submissions</span>}
                {show.decisionsReleased && <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] text-muted ring-1 ring-black/5">Decisions released</span>}
                {past && <span className="rounded-full bg-ink/80 px-2.5 py-0.5 text-[11px] text-white">Closed</span>}
                {(markedClosed || !past) && <CloseShowButton showId={show.id} closed={markedClosed} />}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <h1 className="font-display text-4xl sm:text-5xl">{show.name}</h1>
                <ShowSwitcher current={show.id} shows={shows.filter((x) => x.type !== "ARRAE Finds").map((x) => ({ id: x.id, name: x.name }))} />
              </div>
              {dates.length > 0 && <p className="mt-1 text-sm text-muted">{dates.join(" · ")}</p>}
            </div>
            <dl className="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4">
              {kpis.map((k) => (
                <div key={k.label}>
                  <dt className="text-xs text-muted">{k.label}</dt>
                  <dd className="kpi mt-1 text-4xl">{k.value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <StageTabs showId={show.id} current={current} facts={facts} />
        </div>
      </header>
      {children}
    </div>
  );
}
