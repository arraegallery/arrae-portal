import { and, asc, desc, eq, gte, isNull, lte, or } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, schema as s } from "@/db";
import { addDays, galleryNow, weekday } from "./schedule";
import { arraeRecipients, notifyEmail, portalUrl } from "./notify";
import { requireTeam, type TeamRole } from "./team";

/** Server-only helpers for interns: who may see what, hours progress, and the shared settings. */

export type Internship = typeof s.internships.$inferSelect;
export type InternCard = typeof s.internCards.$inferSelect;

export { COURSES, CREDIT_OPTIONS, CARD_STATUSES, semesterPresets, wordCount } from "./intern-kinds";

/** The gallery side of FIU's contract, typed once in Settings. */
export type Supervisor = { name: string; title: string; institution: string; address: string; phone: string; email: string };
const DEFAULT_SUPERVISOR: Supervisor = {
  name: "Anai Fonte",
  title: "Owner",
  institution: "ARRAE Gallery",
  address: "3680 Grand Avenue, Miami, FL 33133",
  phone: "",
  email: "hello@arraegallery.com",
};

export async function getSupervisor(): Promise<Supervisor> {
  const [row] = await db.select().from(s.appSettings).where(eq(s.appSettings.key, "intern_supervisor"));
  try {
    return { ...DEFAULT_SUPERVISOR, ...(row ? (JSON.parse(row.value) as Partial<Supervisor>) : {}) };
  } catch {
    return DEFAULT_SUPERVISOR;
  }
}

export async function saveSupervisor(v: Supervisor) {
  const clean = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x ?? "").trim().slice(0, 200)])) as Supervisor;
  await db
    .insert(s.appSettings)
    .values({ key: "intern_supervisor", value: JSON.stringify(clean) })
    .onConflictDoUpdate({ target: s.appSettings.key, set: { value: JSON.stringify(clean) } });
}

/** The intern's own internship that is still running (the newest one). */
export async function myInternship(email: string) {
  const [row] = await db
    .select()
    .from(s.internships)
    .where(and(eq(s.internships.email, email.toLowerCase()), isNull(s.internships.endedAt)))
    .orderBy(desc(s.internships.createdAt))
    .limit(1);
  return row ?? null;
}

export async function managesAnyIntern(email: string) {
  const [row] = await db
    .select({ id: s.internships.id })
    .from(s.internships)
    .where(and(eq(s.internships.managerEmail, email.toLowerCase()), isNull(s.internships.endedAt)))
    .limit(1);
  return !!row;
}

export type InternRole = "owner" | "manager" | "intern";

/**
 * Opens one internship for the signed-in person, or a 404. Owners see everything, the
 * manager sees the board and hours (never the private details), the intern sees their own.
 */
export async function internAccess(id: string): Promise<{ email: string; teamRole: TeamRole; role: InternRole; internship: Internship }> {
  const me = await requireTeam();
  const [row] = await db.select().from(s.internships).where(eq(s.internships.id, id));
  if (!row) notFound();
  const role: InternRole | null = me.role === "owner" ? "owner" : row.email === me.email ? "intern" : row.managerEmail === me.email ? "manager" : null;
  if (!role) notFound();
  return { email: me.email, teamRole: me.role, role, internship: row };
}

/** For server actions: same as internAccess, but limited to the listed roles. */
export async function internAs(id: string, roles: InternRole[]) {
  const a = await internAccess(id);
  if (!roles.includes(a.role)) throw new Error("You can't change this");
  return a;
}

/** Hours logged inside the internship's dates, and whether the intern is keeping pace. */
export async function hoursProgress(i: Internship) {
  const today = galleryNow().date;
  const logs = await db
    .select()
    .from(s.hourLogs)
    .where(and(eq(s.hourLogs.email, i.email), gte(s.hourLogs.date, i.startDate), lte(s.hourLogs.date, i.endDate)))
    .orderBy(asc(s.hourLogs.date), asc(s.hourLogs.startTime));
  const minutes = logs.reduce((n, l) => n + l.minutes, 0);
  return { logs, ...pace(i, minutes, today) };
}

export function pace(i: Pick<Internship, "startDate" | "endDate" | "requiredHours">, minutes: number, today: string) {
  const logged = minutes / 60;
  const required = i.requiredHours;
  const left = Math.max(0, required - logged);
  const totalDays = Math.max(1, daysBetween(i.startDate, i.endDate) + 1);
  const totalWeeks = totalDays / 7;
  const weeklyTarget = required / totalWeeks;
  const started = today >= i.startDate;
  const elapsedDays = started ? Math.min(totalDays, daysBetween(i.startDate, today) + 1) : 0;
  const expected = (required * elapsedDays) / totalDays;
  const weeksLeft = Math.max(0, daysBetween(today, i.endDate) + 1) / 7;
  const neededPerWeek = left <= 0 ? 0 : weeksLeft > 0 ? left / weeksLeft : left;
  const behindBy = Math.max(0, expected - logged);
  const state: "done" | "not-started" | "on-track" | "behind" = left <= 0 ? "done" : !started ? "not-started" : behindBy > weeklyTarget ? "behind" : "on-track";
  return { logged, required, left, weeklyTarget, neededPerWeek, expected, behindBy, state, weeksLeft };
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Monday of the week a date falls in. */
export const weekOf = (d: string) => addDays(d, -((weekday(d) + 6) % 7));

/** Everyone who should hear about an intern's work: the owners' inbox plus the manager. */
export function overseers(i: Internship) {
  return [...arraeRecipients(), ...(i.managerEmail ? [i.managerEmail] : [])].filter((e, n, a) => a.indexOf(e) === n);
}

export const internName = (i: Pick<Internship, "name">) => i.name.split(/\s+/)[0] || i.name;
export const internUrl = (i: Internship, who: "intern" | "staff", tab = "") =>
  portalUrl(who === "intern" ? `/admin/internship${tab ? `?tab=${tab}` : ""}` : `/admin/interns/${i.id}${tab ? `?tab=${tab}` : ""}`);

/** The welcome email that walks a new intern through the portal. */
export async function sendInternWelcome(i: Internship) {
  const fiu = i.school === "fiu";
  const steps = [
    "Click the button below and sign in with this email address. We'll email you a sign-in link (no password needed).",
    ...(fiu
      ? [
          'Open "My internship" in the top menu and fill in your FIU details: Panther ID, FIU email, phone, course and credits.',
          "On the same page, upload the internship contract your professor or department gave you (the blank PDF). If you don't have one, skip this: we use FIU Art + Art History's standard contract.",
          "We add your duties and learning outcomes to the contract and sign it. You'll get an email; then sign it in the portal (draw your signature with your finger or mouse), download it and email it to your department.",
        ]
      : ['Open "My internship" in the top menu and check your details.']),
    'Look at your board ("Board" tab). Your semester duties are at the top, and your tasks, with their due dates, are in columns: To do, In progress, Submitted, Done. Drag a card along as you work, or use the buttons on it.',
    'After every shift, log your hours on "My shifts" and write a line under "What I did". You can pick the board card you worked on. This becomes your journal.',
    'To hand in work, open the card, upload your file or paste a link, and click "Submit for review". Star the best pieces as work samples.',
    "Every Sunday we'll remind you to write a few sentences for the week: what you accomplished and what you learned.",
    ...(fiu
      ? [
          `At the end, the portal puts together everything FIU asks for: your hours log, journal, work samples and a final report of 500 words or more. You need ${fmtHours(i.requiredHours)} hours by ${dayLong(i.endDate)}, and the "Hours" tab shows if you're on track.`,
        ]
      : [`You need ${fmtHours(i.requiredHours)} hours by ${dayLong(i.endDate)}. The "Hours" tab shows if you're on track.`]),
  ];
  const ok = await notifyEmail([i.email], {
    subject: "Welcome to your ARRAE internship",
    heading: `Welcome, ${internName(i)}!`,
    body: `We're so happy to have you at ARRAE Gallery for ${i.semester}. Everything for your internship lives in the ARRAE portal. Here's how to get set up:\n\n${steps.map((t, n) => `${n + 1}. ${t}`).join("\n\n")}\n\nIf anything is unclear, just reply to this email.`,
    buttonLabel: "Sign in and get started",
    buttonUrl: portalUrl("/login"),
  });
  if (ok) await db.update(s.internships).set({ welcomeSentAt: new Date() }).where(eq(s.internships.id, i.id));
  return ok;
}

export const fmtHours = (h: number) => (Math.round(h * 10) / 10).toString();
export const dayLong = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });
export const dayShort = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

/** Internships the signed-in staff member may open (owners: all). */
export async function listInternships(email: string, role: TeamRole) {
  const rows = await db.select().from(s.internships).orderBy(desc(s.internships.startDate), asc(s.internships.name));
  return role === "owner" ? rows : rows.filter((r) => r.managerEmail === email || r.email === email);
}

/** Running internships, for the daily reminder job. */
export async function runningInternships() {
  const today = galleryNow().date;
  return db
    .select()
    .from(s.internships)
    .where(and(isNull(s.internships.endedAt), lte(s.internships.startDate, addDays(today, 14)), or(gte(s.internships.endDate, addDays(today, -7)))));
}
