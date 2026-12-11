import { and, eq, inArray, ne } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { addDays, galleryNow, weekday } from "./schedule";
import { notifyEmail, portalUrl } from "./notify";
import { dayLong, fmtHours, hoursProgress, internName, internUrl, overseers, runningInternships, weekOf } from "./interns";

/**
 * The interns' daily emails, run by the schedule cron: due-date reminders (2 days before,
 * on the day, overdue), a Monday summary, a Sunday "write your journal" nudge, and a
 * behind-pace alert at most once a week. Every send is recorded, so it never repeats.
 */
export async function runInternJobs(now = galleryNow()) {
  const today = now.date;
  const out = { soon: 0, due: 0, late: 0, weekly: 0, journal: 0, behind: 0 };
  // Not before 7am gallery time, so nobody gets a reminder in the night.
  if (now.stamp.slice(11, 16) < "07:00") return out;
  const list = (await runningInternships()).filter((i) => i.startDate <= addDays(today, 7));
  if (!list.length) return out;

  const cards = await db
    .select()
    .from(s.internCards)
    .where(and(inArray(s.internCards.internshipId, list.map((i) => i.id)), ne(s.internCards.status, "done")));

  for (const i of list) {
    const mine = cards.filter((c) => c.internshipId === i.id && c.dueDate);
    const first = internName(i);
    const board = internUrl(i, "intern", "board");

    for (const c of mine) {
      const due = c.dueDate!;
      const waiting = c.status === "review"; // handed in: no nagging
      if (!waiting && due > today && due <= addDays(today, 2) && !c.remindedSoonAt) {
        if (await notifyEmail([i.email], { subject: `Coming up: ${c.title}`, body: `Hi ${first},\n\n"${c.title}" is due ${dayLong(due)}.`, buttonLabel: "Open my board", buttonUrl: board }))
          out.soon++;
        await db.update(s.internCards).set({ remindedSoonAt: new Date() }).where(eq(s.internCards.id, c.id));
      } else if (!waiting && due === today && !c.remindedDueAt) {
        if (await notifyEmail([i.email], { subject: `Due today: ${c.title}`, body: `Hi ${first},\n\n"${c.title}" is due today. When it's ready, upload it on the card and click "Submit for review".`, buttonLabel: "Open my board", buttonUrl: board }))
          out.due++;
        await db.update(s.internCards).set({ remindedDueAt: new Date(), remindedSoonAt: c.remindedSoonAt ?? new Date() }).where(eq(s.internCards.id, c.id));
      } else if (!waiting && due < today && !c.remindedLateAt) {
        await notifyEmail([i.email], { subject: `Overdue: ${c.title}`, body: `Hi ${first},\n\n"${c.title}" was due ${dayLong(due)}. If you need more time, leave a comment on the card.`, buttonLabel: "Open my board", buttonUrl: board });
        await notifyEmail(overseers(i), { subject: `${i.name}: overdue task`, body: `"${c.title}" was due ${dayLong(due)} and hasn't been submitted yet.`, buttonLabel: "Open the board", buttonUrl: internUrl(i, "staff", "board") });
        out.late++;
        await db.update(s.internCards).set({ remindedLateAt: new Date() }).where(eq(s.internCards.id, c.id));
      }
    }

    if (today < i.startDate || today > i.endDate) continue;
    const p = await hoursProgress(i);

    // Monday: the week ahead.
    if (weekday(today) === 1 && (await once(`intern_weekly:${i.id}:${today}`))) {
      const week = mine.filter((c) => c.dueDate! <= addDays(today, 6)).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
      const lines = week.map((c) => `• ${c.title}: ${c.dueDate! < today ? "overdue" : `due ${dayLong(c.dueDate!)}`}`);
      if (
        await notifyEmail([i.email], {
          subject: "Your internship this week",
          heading: "Your week at ARRAE",
          body: `Hi ${first},\n\n${lines.length ? `Due this week:\n${lines.join("\n")}` : "Nothing is due this week on your board."}\n\nHours: ${fmtHours(p.logged)} of ${fmtHours(p.required)}. ${p.state === "behind" ? `You're behind. About ${fmtHours(p.neededPerWeek)} hours a week will get you there by ${dayLong(i.endDate)}.` : p.state === "done" ? "All your required hours are in!" : `About ${fmtHours(p.neededPerWeek)} hours a week keeps you on track.`}`,
          buttonLabel: "Open my board",
          buttonUrl: board,
        })
      )
        out.weekly++;
    }

    // Sunday: write the week's journal, unless it's already written.
    if (weekday(today) === 0) {
      const wk = weekOf(today);
      const [j] = await db.select().from(s.internJournal).where(and(eq(s.internJournal.internshipId, i.id), eq(s.internJournal.weekStart, wk)));
      if (!j && (await once(`intern_journal_prompt:${i.id}:${today}`)))
        if (
          await notifyEmail([i.email], {
            subject: "Write this week's journal",
            body: `Hi ${first},\n\nTake two minutes to write this week's journal: what you accomplished and what you learned. It's part of what FIU grades, and it's much easier to do each week than all at the end.`,
            buttonLabel: "Write it now",
            buttonUrl: internUrl(i, "intern", "hours"),
          })
        )
          out.journal++;
    }

    // Behind pace: tell the intern and ARRAE, at most once a week.
    if (p.state === "behind" && (!i.behindAlertAt || i.behindAlertAt <= addDays(today, -7))) {
      await notifyEmail([i.email], {
        subject: "You're behind on your internship hours",
        body: `Hi ${first},\n\nYou've logged ${fmtHours(p.logged)} of ${fmtHours(p.required)} hours, about ${fmtHours(p.behindBy)} behind where you should be. To finish by ${dayLong(i.endDate)} you need about ${fmtHours(p.neededPerWeek)} hours a week. If you've worked hours you haven't logged yet, log them on your schedule page. Otherwise, pick up an open shift or talk to ARRAE about extra work.`,
        buttonLabel: "Open my schedule",
        buttonUrl: portalUrl("/schedule"),
      });
      await notifyEmail(overseers(i), {
        subject: `${i.name} is behind on hours`,
        body: `${i.name} has logged ${fmtHours(p.logged)} of ${fmtHours(p.required)} hours, about ${fmtHours(p.behindBy)} behind pace. They need about ${fmtHours(p.neededPerWeek)} hours a week to finish by ${dayLong(i.endDate)}.`,
        buttonLabel: "Open their hours",
        buttonUrl: internUrl(i, "staff", "hours"),
      });
      await db.update(s.internships).set({ behindAlertAt: today }).where(eq(s.internships.id, i.id));
      out.behind++;
    }
  }
  return out;
}

/** True the first time a key is claimed; false after that. */
async function once(key: string) {
  const r = await db.insert(s.appSettings).values({ key, value: new Date().toISOString() }).onConflictDoNothing().returning({ key: s.appSettings.key });
  return r.length > 0;
}


