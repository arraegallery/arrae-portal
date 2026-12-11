import Link from "next/link";
import { getNewSubmissionCount, getUnreadCount } from "@/lib/queries";
import { galleryToday, getAllShowOverviews } from "@/lib/show-stage";

const days = (from: string, to: string) => Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400000);

/** Home's top row: four big numbers that say what needs you today, each a link to where you act on it. */
export async function HomeTop({ email }: { email: string }) {
  const [unread, fresh, shows] = await Promise.all([getUnreadCount(), getNewSubmissionCount(email), getAllShowOverviews()]);
  const today = galleryToday();
  const onView = shows.filter((o) => o.current === "close" && (!o.show.closesOn || o.show.closesOn >= today)).sort((a, b) => b.facts.selected - a.facts.selected)[0];
  const open = shows.filter((o) => o.show.openForSubmissions).sort((a, b) => (a.show.applicationDeadline ?? "9").localeCompare(b.show.applicationDeadline ?? "9"))[0];
  const installing = shows.find((o) => o.current === "install");

  const tiles: { label: string; value: number | string; unit?: string; sub: string; href: string; accent?: boolean }[] = [
    { label: "Unread messages", value: unread, sub: unread ? "Artists waiting on a reply" : "You're all caught up", href: "/admin/inbox", accent: unread > 0 },
    { label: "New submissions", value: fresh, sub: "Since you last looked", href: "/admin/new" },
  ];
  if (open)
    tiles.push({
      label: `${open.show.name} · open call`,
      value: open.facts.applicants,
      unit: "applicants",
      sub: open.show.applicationDeadline ? `${Math.max(0, days(today, open.show.applicationDeadline))} days until submissions close` : `${open.facts.works} works submitted`,
      href: `/admin/s/${open.show.id}/review`,
    });
  const wall = installing ?? onView;
  if (wall)
    tiles.push({
      label: installing ? `${wall.show.name} · arriving` : `${wall.show.name} · on view`,
      value: installing ? wall.facts.received : wall.facts.selected,
      unit: installing ? `of ${wall.facts.selected}` : "works",
      sub: installing
        ? "Works dropped off so far"
        : wall.show.closesOn
          ? `Closes in ${days(today, wall.show.closesOn)} days`
          : "In the gallery now",
      href: `/admin/s/${wall.show.id}/${wall.current}`,
    });

  return (
    <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((t) => (
        <Link
          key={t.label}
          href={t.href}
          className={`group relative flex min-h-40 flex-col justify-between overflow-hidden rounded-[1.75rem] p-5 transition hover:-translate-y-0.5 hover:shadow-md ${t.accent ? "bg-coral/20 ring-1 ring-coral/25 backdrop-blur" : "glass"}`}
        >
          <span className="flex items-start justify-between gap-3">
            <span className="text-sm text-ink/70">{t.label}</span>
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm transition group-hover:rotate-[-45deg] ${t.accent ? "bg-coral text-white" : "bg-white text-ink ring-1 ring-black/5"}`}>→</span>
          </span>
          <span>
            <span className="flex items-baseline gap-2">
              <span className="kpi text-6xl">{t.value}</span>
              {t.unit && <span className="text-sm text-ink/60">{t.unit}</span>}
            </span>
            <span className="mt-2 block text-xs text-ink/60">{t.sub}</span>
          </span>
        </Link>
      ))}
    </section>
  );
}
