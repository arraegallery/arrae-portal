import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { getGallerySigner } from "@/lib/agreement";
import { boardCards } from "@/lib/intern-board";
import { COURSES, wordCount } from "@/lib/intern-kinds";
import { dayLong, dayShort, hoursProgress, internName, weekOf, type InternRole, type Internship } from "@/lib/interns";
import { addDays, clock, galleryNow, hoursLabel } from "@/lib/schedule";
import { Board } from "./Board";
import { teamForManager } from "./actions";
import { ContractOwnerPanel, EvaluationEditor, HoursBar, InternAdminActions, InternForm, JournalWeek, Onboarding, PlanEditor, ReportEditor } from "./InternParts";

const NYd = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" }) : null);

export type Tab = "overview" | "board" | "hours" | "packet";

export function tabsFor(role: InternRole): { id: Tab; label: string }[] {
  if (role === "manager")
    return [
      { id: "board", label: "Board" },
      { id: "hours", label: "Hours & journal" },
    ];
  return [
    { id: "overview", label: role === "intern" ? "My details & contract" : "Details & contract" },
    { id: "board", label: "Board" },
    { id: "hours", label: "Hours & journal" },
    { id: "packet", label: role === "intern" ? "Final report & packet" : "Report, evaluation & packet" },
  ];
}

export async function InternView({ i, role, me, tab, base, added }: { i: Internship; role: InternRole; me: string; tab: Tab; base: string; added?: string }) {
  const tabs = tabsFor(role);
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;
  const today = galleryNow().date;
  const fiu = i.school === "fiu";
  const progress = await hoursProgress(i);
  const p = { ...progress, logs: undefined };
  const end = dayShort(i.endDate);
  const first = internName(i);

  return (
    <main className="mx-auto max-w-6xl px-4 pb-24">
      <section className="flex flex-wrap items-end justify-between gap-4 py-6">
        <div>
          {role !== "intern" && (
            <Link href="/admin/interns" className="text-xs uppercase tracking-[0.2em] text-muted hover:underline">
              ← Interns
            </Link>
          )}
          <h1 className="font-display text-4xl">{role === "intern" ? "My internship" : i.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {i.semester} · {dayShort(i.startDate)} to {dayShort(i.endDate)}
            {fiu ? " · FIU" : ""}
            {i.endedAt ? " · finished" : ""}
          </p>
        </div>
        <div className="w-full max-w-sm rounded-lg bg-white p-3 ring-1 ring-line">
          <HoursBar p={p} endLabel={end} />
        </div>
      </section>

      {added && (
        <p className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
          {i.name} is added.{" "}
          {added === "emailed"
            ? "The welcome email is on its way."
            : added === "not-emailed"
              ? "The welcome email didn't go out. Use “Send the welcome email” below."
              : "No email was sent. Use “Send the welcome email” below when you're ready."}
        </p>
      )}

      <nav className="mb-6 flex flex-wrap gap-1 border-b border-line text-sm">
        {tabs.map((t) => (
          <Link key={t.id} href={`${base}?tab=${t.id}`} className={`-mb-px rounded-t-md px-3 py-2 ${current === t.id ? "border border-b-white border-line bg-white font-medium" : "text-muted hover:text-ink"}`}>
            {t.label}
          </Link>
        ))}
      </nav>

      {current === "overview" && <Overview i={i} role={role} today={today} />}
      {current === "board" && (
        <>
          <Duties i={i} />
          <Board internshipId={i.id} role={role} me={me} cards={await boardCards(i.id)} today={today} internFirst={first} />
        </>
      )}
      {current === "hours" && <Hours i={i} role={role} logs={progress.logs} today={today} />}
      {current === "packet" && <Packet i={i} role={role} loggedEnough={progress.left <= 0} />}
    </main>
  );
}

function Duties({ i }: { i: Internship }) {
  const desc = (i.duties ?? "").trim();
  const items = i.plan.filter((p) => p.text.trim());
  if (!desc && !items.length) return null;
  return (
    <section className="mb-4 rounded-lg bg-white p-3 ring-1 ring-line">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Your internship</h2>
      {desc && <p className="mt-1 whitespace-pre-line text-sm">{desc}</p>}
      {items.length > 0 && (
        <>
          <h3 className="mt-2 text-xs font-semibold uppercase tracking-wider text-muted">Key responsibilities and learning outcomes</h3>
          <ul className="mt-1 grid gap-x-6 text-sm sm:grid-cols-2">
            {items.map((p) => (
              <li key={p.key}>
                · {p.text}
                {p.due && <span className="text-muted"> (due {dayShort(p.due)})</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

async function Overview({ i, role, today }: { i: Internship; role: InternRole; today: string }) {
  const fiu = i.school === "fiu";
  const form = i.ownContractPath ? { name: i.ownContractName ?? "Department contract", note: i.ownContractNote, at: NYd(i.ownContractAt) ?? "" } : null;
  const course = COURSES.find((c) => c.id === i.course)?.id;
  if (role === "intern") {
    return (
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="rounded-lg bg-white p-4 ring-1 ring-line">
          {!i.studentSignedAt && fiu && (
            <p className="mb-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
              Welcome, {internName(i)}! Start here: fill in your details and upload your department&apos;s internship contract. It has to be approved before your internship starts.
            </p>
          )}
          <Onboarding
            id={i.id}
            fiu={fiu}
            canEdit
            signedAt={NYd(i.studentSignedAt)}
            arraeSigned={NYd(i.supervisorSignedAt)}
            form={form}
            initial={{ pantherId: i.pantherId ?? "", studentEmail: i.studentEmail ?? "", phone: i.phone ?? "", course: i.course ?? "", credits: i.credits }}
          />
        </div>
        <aside className="space-y-3 text-sm">
          {fiu && (
            <div className="rounded-lg bg-white p-3 ring-1 ring-line">
              <p className="font-medium">Your contract</p>
              <p className="mt-1 text-muted">
                {i.studentSignedAt
                  ? "Signed by ARRAE and you. Email it to your department for their signatures."
                  : i.supervisorSignedAt
                    ? "ARRAE signed. Your turn: sign it in step 3."
                    : "ARRAE adds your duties and signs first. You'll get an email."}
              </p>
              <a href={`/api/interns/${i.id}/contract`} className="mt-2 inline-block underline">
                Download it (PDF)
              </a>
            </div>
          )}
          <div className="rounded-lg bg-white p-3 ring-1 ring-line">
            <p className="font-medium">How it works</p>
            <ol className="mt-1 list-decimal space-y-1 pl-4 text-muted">
              <li>Your tasks are on the Board tab. Drag a card along as you work.</li>
              <li>Hand in work on the card: upload it or paste a link, then &ldquo;Submit for review&rdquo;.</li>
              <li>After each shift, log your hours on My shifts with a line about what you did.</li>
              <li>Each Sunday, write a short reflection on the Hours &amp; journal tab.</li>
              <li>At the end, write your final report. The portal builds your packet.</li>
            </ol>
          </div>
        </aside>
      </div>
    );
  }

  const [signer, managers, earlier] = await Promise.all([getGallerySigner(), teamForManager(), Promise.resolve([])]);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="rounded-lg bg-white p-4 ring-1 ring-line">
        <h2 className="font-display text-2xl">Details</h2>
        <dl className="mt-3 grid grid-cols-[150px_1fr] gap-y-1.5 text-sm">
          <dt className="text-muted">Sign-in email</dt>
          <dd>{i.email}</dd>
          <dt className="text-muted">Phone</dt>
          <dd>{i.phone || "—"}</dd>
          {fiu && (
            <>
              <dt className="text-muted">Panther ID</dt>
              <dd>{i.pantherId || "—"}</dd>
              <dt className="text-muted">FIU email</dt>
              <dd>{i.studentEmail || "—"}</dd>
              <dt className="text-muted">Course</dt>
              <dd>{course || "—"}</dd>
              <dt className="text-muted">Credits</dt>
              <dd>{i.credits ?? "—"}</dd>
            </>
          )}
          <dt className="text-muted">Required hours</dt>
          <dd>{i.requiredHours}</dd>
          <dt className="text-muted">Manager</dt>
          <dd>{i.managerEmail ? (managers.find((m) => m.email === i.managerEmail)?.name ?? i.managerEmail) : "—"}</dd>
          <dt className="text-muted">Welcome email</dt>
          <dd>{i.welcomeSentAt ? `Sent ${NYd(i.welcomeSentAt)}` : "Not sent"}</dd>
          <dt className="text-muted">Details filled in</dt>
          <dd>{i.detailsAt ? NYd(i.detailsAt) : "Not yet"}</dd>
        </dl>
        <div className="mt-4">
          <InternAdminActions id={i.id} ended={!!i.endedAt} welcomeSent={i.welcomeSentAt?.toISOString() ?? null} />
        </div>
      </section>

      {fiu ? (
        <section className="rounded-lg bg-white p-4 ring-1 ring-line">
          <h2 className="font-display text-2xl">FIU contract</h2>
          <div className="mt-3">
            <ContractOwnerPanel
              id={i.id}
              details={NYd(i.detailsAt)}
              form={form}
              hasDuties={!!(i.duties ?? "").trim() || i.plan.length > 0}
              studentSigned={NYd(i.studentSignedAt)}
              supervisorSigned={NYd(i.supervisorSignedAt)}
              fiuSigned={NYd(i.fiuSignedAt)}
              savedSignature={signer.signature}
            />
          </div>
        </section>
      ) : (
        <section className="rounded-lg bg-white p-4 text-sm text-muted ring-1 ring-line">Not an FIU intern, so there is no FIU contract. Tick &ldquo;FIU intern&rdquo; below to add one.</section>
      )}

      <section className="rounded-lg bg-white p-4 ring-1 ring-line lg:col-span-2">
        <h2 className="font-display text-2xl">Duties and learning outcomes</h2>
        <p className="mt-1 text-sm text-muted">This fills the duties box on the contract. Each line ticked &ldquo;Board&rdquo; becomes a card on the intern&apos;s board with its due date.</p>
        <div className="mt-3">
          <PlanEditor id={i.id} initialDuties={i.duties ?? ""} initialPlan={i.plan} signed={!!i.supervisorSignedAt} start={i.startDate} end={i.endDate} />
        </div>
      </section>

      <details className="rounded-lg bg-white p-4 ring-1 ring-line lg:col-span-2">
        <summary className="cursor-pointer font-display text-xl">Edit name, semester, hours and manager</summary>
        <div className="mt-4">
          <InternForm
            id={i.id}
            today={today}
            managers={managers.filter((m) => m.email !== i.email)}
            earlier={earlier}
            initial={{ name: i.name, email: i.email, fiu, semester: i.semester, startDate: i.startDate, endDate: i.endDate, requiredHours: i.requiredHours, managerEmail: i.managerEmail }}
          />
        </div>
      </details>
    </div>
  );
}

async function Hours({ i, role, logs, today }: { i: Internship; role: InternRole; logs: (typeof s.hourLogs.$inferSelect)[]; today: string }) {
  const [journal, cards] = await Promise.all([
    db.select().from(s.internJournal).where(eq(s.internJournal.internshipId, i.id)).orderBy(asc(s.internJournal.weekStart)),
    db.select({ id: s.internCards.id, title: s.internCards.title }).from(s.internCards).where(eq(s.internCards.internshipId, i.id)),
  ]);
  const cardTitle = new Map(cards.map((c) => [c.id, c.title]));
  const last = today < i.endDate ? today : i.endDate;
  const weeks: string[] = [];
  for (let w = weekOf(i.startDate); w <= last; w = addDays(w, 7)) weeks.push(w);
  for (const j of journal) if (!weeks.includes(j.weekStart)) weeks.push(j.weekStart);
  weeks.sort().reverse();
  const dayLine = (l: (typeof logs)[number]) =>
    `${new Date(`${l.date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })} · ${hoursLabel(l.minutes)}${l.note ? ` · ${l.note}` : ""}${l.cardId && cardTitle.get(l.cardId) ? ` (${cardTitle.get(l.cardId)})` : ""}`;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="font-display text-2xl">Journal</h2>
          <p className="text-xs text-muted">One reflection a week, plus the &ldquo;What I did&rdquo; lines from each hours entry.</p>
        </div>
        {!weeks.length && <p className="mt-2 text-sm text-muted">The journal starts on {dayLong(i.startDate)}.</p>}
        <ul className="mt-3 space-y-3">
          {weeks.map((w) => (
            <JournalWeek
              key={w}
              id={i.id}
              week={w}
              label={`Week of ${dayShort(w)}`}
              initial={journal.find((j) => j.weekStart === w)?.body ?? ""}
              canEdit={role === "intern"}
              dayLines={logs.filter((l) => weekOf(l.date) === w).map(dayLine)}
            />
          ))}
        </ul>
      </section>
      <section>
        <div className="flex items-end justify-between">
          <h2 className="font-display text-2xl">Hours log</h2>
          {role === "intern" && (
            <Link href="/schedule" className="rounded-md bg-ink px-3 py-1.5 text-sm text-white">
              Log hours
            </Link>
          )}
        </div>
        <ul className="mt-3 divide-y divide-line rounded-lg bg-white text-sm ring-1 ring-line">
          {[...logs].reverse().map((l) => (
            <li key={l.id} className="px-3 py-2">
              <div className="flex justify-between gap-2">
                <span>
                  {new Date(`${l.date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })} · {clock(l.startTime)}–{clock(l.endTime)}
                </span>
                <span className="font-semibold">{hoursLabel(l.minutes)}</span>
              </div>
              {(l.note || l.cardId) && (
                <p className="text-xs text-muted">
                  {l.note}
                  {l.cardId && cardTitle.get(l.cardId) ? ` · ${cardTitle.get(l.cardId)}` : ""}
                </p>
              )}
            </li>
          ))}
          {!logs.length && <li className="px-3 py-3 text-muted">No hours logged between {dayShort(i.startDate)} and {dayShort(i.endDate)} yet.</li>}
        </ul>
        {role === "owner" && (
          <p className="mt-2 text-xs text-muted">
            To add or fix an entry, use{" "}
            <Link href="/admin/schedule" className="underline">
              Team schedule
            </Link>
            .
          </p>
        )}
      </section>
    </div>
  );
}

async function Packet({ i, role, loggedEnough }: { i: Internship; role: InternRole; loggedEnough: boolean }) {
  const fiu = i.school === "fiu";
  const [journal, samples] = await Promise.all([
    db.select({ w: s.internJournal.weekStart }).from(s.internJournal).where(eq(s.internJournal.internshipId, i.id)),
    db.select({ id: s.internFiles.id }).from(s.internFiles).where(eq(s.internFiles.internshipId, i.id)),
  ]);
  const starred = (await db.select({ ws: s.internFiles.workSample }).from(s.internFiles).where(eq(s.internFiles.internshipId, i.id))).filter((f) => f.ws).length;
  const words = wordCount(i.finalReport);
  const items: { done: boolean; label: string; note: string }[] = [
    { done: loggedEnough, label: "Log of hours", note: loggedEnough ? "All required hours are logged." : "Not all required hours are logged yet." },
    { done: journal.length > 0, label: "Journal", note: `${journal.length} weekly reflection${journal.length === 1 ? "" : "s"}, plus the daily “What I did” lines.` },
    { done: starred > 0, label: "Examples of work", note: `${starred} starred work sample${starred === 1 ? "" : "s"} (of ${samples.length} uploads). Star them on the board cards.` },
    { done: !!i.finalReportAt && (!fiu || words >= 500), label: "Final report", note: `${words} words${fiu ? " (500 or more)" : ""}${i.finalReportAt ? ", finished" : ", draft"}.` },
    ...(role === "owner" ? [{ done: !!i.evaluationSignedAt, label: "Supervisor evaluation", note: i.evaluationSignedAt ? "Written and signed." : "Written and signed by you, below." }] : []),
  ];
  const signer = role === "owner" ? await getGallerySigner() : null;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-6">
        <section className="rounded-lg bg-white p-4 ring-1 ring-line">
          <h2 className="font-display text-2xl">Final report</h2>
          <div className="mt-2">
            <ReportEditor id={i.id} initial={i.finalReport ?? ""} finishedAt={NYd(i.finalReportAt)} fiu={fiu} canEdit={role === "intern"} />
          </div>
        </section>
        {role === "owner" && (
          <section className="rounded-lg bg-white p-4 ring-1 ring-line">
            <h2 className="font-display text-2xl">Your evaluation</h2>
            <div className="mt-2">
              <EvaluationEditor id={i.id} initial={i.evaluation ?? ""} signedAt={NYd(i.evaluationSignedAt)} savedSignature={signer?.signature ?? null} />
            </div>
          </section>
        )}
      </div>
      <aside className="space-y-3">
        <section className="rounded-lg bg-white p-4 ring-1 ring-line">
          <h2 className="font-display text-xl">{fiu ? "What FIU needs" : "End-of-semester packet"}</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {items.map((x) => (
              <li key={x.label} className="flex gap-2">
                <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${x.done ? "bg-emerald-600 text-white" : "bg-white ring-1 ring-line"}`}>{x.done ? "✓" : ""}</span>
                <span>
                  <b>{x.label}</b>
                  <span className="block text-xs text-muted">{x.note}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col gap-2">
            <a href={`/api/interns/${i.id}/packet`} className="rounded-md bg-ink px-4 py-2 text-center text-sm text-white">
              {role === "owner" ? "Download complete packet (PDF)" : "Download my packet (PDF)"}
            </a>
            {fiu && (
              <a href={`/api/interns/${i.id}/contract`} className="rounded-md bg-white px-4 py-2 text-center text-sm ring-1 ring-line">
                Download FIU contract only
              </a>
            )}
          </div>
          {role === "owner" && fiu && (
            <p className="mt-3 text-xs text-muted">
              You email the packet to FIU yourself: Prof. Tori Arpad-Cotta (arpadt@fiu.edu) and Christopher Rodriguez Barake (crodri@fiu.edu). Your copy has your evaluation on page 2 of FIU&apos;s form.
            </p>
          )}
          {role === "intern" && <p className="mt-3 text-xs text-muted">Your copy has everything except ARRAE&apos;s evaluation, which ARRAE sends to FIU directly.</p>}
        </section>
      </aside>
    </div>
  );
}
