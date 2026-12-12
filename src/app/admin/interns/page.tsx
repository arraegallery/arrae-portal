import Link from "next/link";
import { redirect } from "next/navigation";
import { listInternships, getSupervisor, hoursProgress, dayShort } from "@/lib/interns";
import { templateInfo } from "@/lib/intern-pdf";
import { requireTeam } from "@/lib/team";
import { HoursBar, SupervisorSettings } from "./InternParts";

export const metadata = { title: "Interns · ARRAE" };

export default async function InternsPage() {
  const { email, role } = await requireTeam();
  const rows = await listInternships(email, role);
  const owner = role === "owner";
  // An intern who isn't a manager has only their own page.
  if (!owner && rows.every((r) => r.email === email)) redirect("/admin/internship");
  const list = rows.filter((r) => r.email !== email);
  const withHours = await Promise.all(list.map(async (r) => ({ r, p: await hoursProgress(r) })));
  const running = withHours.filter((x) => !x.r.endedAt);
  const past = withHours.filter((x) => x.r.endedAt);
  const [sup, tpl] = owner ? await Promise.all([getSupervisor(), templateInfo()]) : [null, null];

  const card = ({ r, p }: (typeof withHours)[number]) => {
    const contract =
      r.school !== "fiu"
        ? null
        : r.studentSignedAt
          ? r.fiuSignedAt
            ? "Contract fully signed"
            : "Contract signed by both of you, with the department"
          : r.supervisorSignedAt
            ? "You signed. Waiting for the intern to sign"
            : r.detailsAt
              ? "Waiting for you: add duties and sign"
              : "Waiting for the intern's details and contract";
    return (
      <li key={r.id}>
        <Link href={`/admin/interns/${r.id}${owner ? "" : "?tab=board"}`} className="block rounded-lg bg-white p-4 ring-1 ring-line hover:ring-ink">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-display text-2xl">{r.name}</span>
            <span className="text-xs text-muted">
              {r.semester} · {dayShort(r.startDate)}–{dayShort(r.endDate)}
              {r.school === "fiu" ? " · FIU" : ""}
            </span>
          </div>
          <div className="mt-2">
            <HoursBar p={{ ...p, logs: undefined } as never} endLabel={dayShort(r.endDate)} compact />
          </div>
          {owner && contract && <p className={`mt-2 text-xs ${r.detailsAt && !r.supervisorSignedAt ? "font-semibold text-amber-800" : "text-muted"}`}>{contract}</p>}
        </Link>
      </li>
    );
  };

  return (
    <main className="mx-auto max-w-5xl px-4 pb-24">
      <section className="flex flex-wrap items-end justify-between gap-4 py-6">
        <div>
          <h1 className="font-display text-4xl">Interns</h1>
          <p className="mt-1 text-sm text-muted">
            {owner ? "Each intern's board, hours, journal and FIU paperwork." : "The interns you help oversee."}
          </p>
        </div>
        {owner && (
          <Link href="/admin/interns/new" className="rounded-md bg-ink px-4 py-2 text-sm text-white">
            + Add intern
          </Link>
        )}
      </section>
      <ul className="grid gap-3 md:grid-cols-2">{running.map(card)}</ul>
      {!running.length && <p className="rounded-lg bg-white p-4 text-sm text-muted ring-1 ring-line">No interns right now.{owner ? " Click “+ Add intern” to add one." : ""}</p>}
      {past.length > 0 && (
        <>
          <h2 className="mt-10 font-display text-2xl">Past interns</h2>
          <ul className="mt-3 grid gap-3 md:grid-cols-2">{past.map(card)}</ul>
        </>
      )}
      {owner && sup && tpl && (
        <details className="mt-10 rounded-lg bg-white p-4 ring-1 ring-line">
          <summary className="cursor-pointer font-display text-xl">Settings: your details on FIU&apos;s contract</summary>
          <div className="mt-3">
            <SupervisorSettings initial={sup} customTemplate={tpl.custom} />
          </div>
        </details>
      )}
    </main>
  );
}
