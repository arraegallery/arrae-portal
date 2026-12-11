"use server";

import { and, eq, inArray, isNull, max } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema as s } from "@/db";
import { asResult } from "@/lib/action-result";
import { adminEmails } from "@/lib/auth";
import { cleanSignature, getGallerySigner } from "@/lib/agreement";
import { IMAGE_BUCKET } from "@/lib/images";
import { CARD_STATUSES, COURSES, CREDIT_OPTIONS, type CardStatus } from "@/lib/intern-kinds";
import { saveTemplatePath } from "@/lib/intern-pdf";
import {
  dayLong,
  internAs,
  internName,
  internUrl,
  overseers,
  saveSupervisor,
  sendInternWelcome,
  weekOf,
  type Internship,
  type Supervisor,
} from "@/lib/interns";
import { arraeRecipients, notifyEmail } from "@/lib/notify";
import { newId } from "@/lib/schedule";
import { putOnSchedule } from "@/lib/schedule-roster";
import { supabaseAdmin } from "@/lib/supabase/server";
import { requireOwner, requireTeam } from "@/lib/team";

const MAX_FILE = 50 * 1024 * 1024;
const isDate = (v: string | null | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const clip = (v: string | null | undefined, n: number) => (v ?? "").trim().slice(0, n) || null;

function refresh(id?: string) {
  revalidatePath("/admin/interns");
  revalidatePath("/admin/internship");
  if (id) revalidatePath(`/admin/interns/${id}`);
}

/* ---------------- Owner: add and manage interns ---------------- */

export type InternInput = {
  name: string;
  email: string;
  fiu: boolean;
  semester: string;
  startDate: string;
  endDate: string;
  requiredHours: number;
  managerEmail: string | null;
  duties: string;
};

function checkInput(v: InternInput) {
  if (!v.name.trim()) throw new Error("Type the intern's name");
  if (!isEmail(v.email.trim())) throw new Error("That doesn't look like an email address");
  if (!v.semester.trim()) throw new Error("Pick the semester");
  if (!isDate(v.startDate) || !isDate(v.endDate)) throw new Error("Pick the start and end dates");
  if (v.endDate <= v.startDate) throw new Error("The end date is before the start date");
  if (!(v.requiredHours > 0) || v.requiredHours > 2000) throw new Error("Type the minimum required hours (for example 144)");
}

async function checkManager(email: string | null) {
  if (!email) return null;
  const e = email.trim().toLowerCase();
  if (adminEmails().includes(e)) return e;
  const [m] = await db.select().from(s.teamMembers).where(and(eq(s.teamMembers.email, e), isNull(s.teamMembers.revokedAt)));
  if (!m) throw new Error("The manager has to be someone on the Team page");
  return e;
}

export async function addIntern(v: InternInput & { welcome: boolean }) {
  return asResult(async () => {
    const actor = await requireOwner();
    checkInput(v);
    const email = v.email.trim().toLowerCase();
    if (adminEmails().includes(email)) throw new Error("That email is an owner's");
    const manager = await checkManager(v.managerEmail);
    if (manager === email) throw new Error("An intern can't be their own manager");
    const name = v.name.trim().slice(0, 120);
    // Interns are team members (limited access) and Gallery Assistants (shifts and hours).
    await db
      .insert(s.teamMembers)
      .values({ email, name, role: "staff", addedBy: actor })
      .onConflictDoUpdate({ target: s.teamMembers.email, set: { name, revokedAt: null } });
    await putOnSchedule(email, name);
    const id = newId("intern");
    const [row] = await db
      .insert(s.internships)
      .values({
        id,
        email,
        name,
        school: v.fiu ? "fiu" : null,
        semester: v.semester.trim().slice(0, 60),
        startDate: v.startDate,
        endDate: v.endDate,
        requiredHours: Math.round(v.requiredHours * 10) / 10,
        managerEmail: manager,
        duties: clip(v.duties, 4000),
        createdBy: actor,
      })
      .returning();
    const emailed = v.welcome ? await sendInternWelcome(row) : false;
    revalidatePath("/admin/team");
    refresh(id);
    return { id, emailed };
  });
}

export async function updateInternship(id: string, v: InternInput) {
  return asResult(async () => {
    const { internship } = await internAs(id, ["owner"]);
    checkInput(v);
    const manager = await checkManager(v.managerEmail);
    if (manager === internship.email) throw new Error("An intern can't be their own manager");
    await db
      .update(s.internships)
      .set({
        name: v.name.trim().slice(0, 120),
        school: v.fiu ? "fiu" : null,
        semester: v.semester.trim().slice(0, 60),
        startDate: v.startDate,
        endDate: v.endDate,
        requiredHours: Math.round(v.requiredHours * 10) / 10,
        managerEmail: manager,
        duties: clip(v.duties, 4000),
      })
      .where(eq(s.internships.id, id));
    refresh(id);
  });
}

export async function resendWelcome(id: string) {
  return asResult(async () => {
    const { internship } = await internAs(id, ["owner"]);
    return sendInternWelcome(internship);
  });
}

/** Marks the internship finished (or running again). Their team access is managed on the Team page. */
export async function setInternshipEnded(id: string, ended: boolean) {
  return asResult(async () => {
    await internAs(id, ["owner"]);
    await db.update(s.internships).set({ endedAt: ended ? new Date() : null }).where(eq(s.internships.id, id));
    refresh(id);
  });
}

export async function deleteInternship(id: string) {
  return asResult(async () => {
    await internAs(id, ["owner"]);
    const files = await db.select({ p: s.internFiles.storagePath }).from(s.internFiles).where(eq(s.internFiles.internshipId, id));
    await db.delete(s.internships).where(eq(s.internships.id, id));
    const paths = files.map((f) => f.p).filter((p): p is string => !!p);
    if (paths.length) await supabaseAdmin().storage.from(IMAGE_BUCKET).remove(paths).catch(() => undefined);
    refresh();
  });
}

export async function saveSupervisorSettings(v: Supervisor) {
  return asResult(async () => {
    await requireOwner();
    await saveSupervisor(v);
    revalidatePath("/admin/interns");
  });
}

/** The owner's saved signature from the Agreements page, if there is one. */
export async function savedOwnerSignature() {
  await requireOwner();
  return (await getGallerySigner()).signature;
}

/** The supervisor signs page 1 of FIU's contract. */
export async function signContractAsSupervisor(id: string, signature: string) {
  return asResult(async () => {
    const { internship: i, email } = await internAs(id, ["owner"]);
    if (i.school !== "fiu") throw new Error("This internship has no FIU contract");
    if (!i.studentSignedAt) throw new Error("The intern hasn't signed yet");
    const sig = cleanSignature(signature);
    if (!sig) throw new Error("Draw your signature first");
    await db.update(s.internships).set({ supervisorSignature: sig, supervisorSignedAt: new Date(), supervisorSignedBy: email }).where(eq(s.internships.id, id));
    await notifyEmail([i.email], {
      subject: "Your FIU internship contract is signed",
      heading: "Your contract is signed",
      body: `Hi ${internName(i)},\n\nARRAE has signed your FIU internship contract. You can download a copy from "My internship" in the portal. FIU's faculty and department chair still need to approve it before your internship starts.`,
      buttonLabel: "Open My internship",
      buttonUrl: internUrl(i, "intern"),
    });
    refresh(id);
  });
}

export async function clearSupervisorSignature(id: string) {
  return asResult(async () => {
    await internAs(id, ["owner"]);
    await db.update(s.internships).set({ supervisorSignature: null, supervisorSignedAt: null, supervisorSignedBy: null }).where(eq(s.internships.id, id));
    refresh(id);
  });
}

/** Storage slot for a file: card uploads, FIU's signed contract, or a newer FIU form. */
async function slot(folder: string, fileName: string, size: number) {
  if (size > MAX_FILE) throw new Error("That file is over 50 MB. Please upload a smaller copy or paste a link instead.");
  const safe = fileName.normalize("NFKD").replace(/[^\w.\- ]+/g, "").trim().replace(/\s+/g, "-").slice(-80) || "file";
  const p = `${folder}/${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}-${safe}`;
  const { data, error } = await supabaseAdmin().storage.from(IMAGE_BUCKET).createSignedUploadUrl(p);
  if (error) throw new Error(`Couldn't prepare the upload: ${error.message}`);
  return { path: data.path, token: data.token };
}

export async function prepareSignedContractUpload(id: string, fileName: string, size: number) {
  return asResult(async () => {
    await internAs(id, ["owner"]);
    return slot(`interns/${id}/contract`, fileName, size);
  });
}

export async function saveSignedContract(id: string, storagePath: string | null) {
  return asResult(async () => {
    const { internship } = await internAs(id, ["owner"]);
    if (storagePath && !storagePath.startsWith(`interns/${id}/contract/`)) throw new Error("That upload doesn't belong to this intern");
    if (internship.fiuSignedPath && internship.fiuSignedPath !== storagePath)
      await supabaseAdmin().storage.from(IMAGE_BUCKET).remove([internship.fiuSignedPath]).catch(() => undefined);
    await db.update(s.internships).set({ fiuSignedPath: storagePath, fiuSignedAt: storagePath ? new Date() : null }).where(eq(s.internships.id, id));
    refresh(id);
  });
}

export async function prepareTemplateUpload(fileName: string, size: number) {
  return asResult(async () => {
    await requireOwner();
    if (!/\.pdf$/i.test(fileName)) throw new Error("Upload FIU's form as a PDF");
    return slot("interns/templates", fileName, size);
  });
}

export async function saveTemplate(storagePath: string | null) {
  return asResult(async () => {
    await requireOwner();
    if (storagePath && !storagePath.startsWith("interns/templates/")) throw new Error("That upload isn't a form template");
    await saveTemplatePath(storagePath);
    revalidatePath("/admin/interns");
  });
}

export async function saveEvaluation(id: string, text: string) {
  return asResult(async () => {
    const { internship } = await internAs(id, ["owner"]);
    if (internship.evaluationSignedAt) throw new Error("The evaluation is signed. Click \"Edit\" to change it, then sign again.");
    await db.update(s.internships).set({ evaluation: clip(text, 20000) }).where(eq(s.internships.id, id));
    refresh(id);
  });
}

export async function signEvaluation(id: string, text: string, signature: string | null) {
  return asResult(async () => {
    await internAs(id, ["owner"]);
    if (!text.trim()) throw new Error("Write the evaluation first");
    const sig = signature ? cleanSignature(signature) : null;
    await db
      .update(s.internships)
      .set({ evaluation: clip(text, 20000), evaluationSignature: sig, evaluationSignedAt: sig ? new Date() : null })
      .where(eq(s.internships.id, id));
    refresh(id);
  });
}

/* ---------------- The intern: details, signature, journal, report ---------------- */

export type MyDetails = { pantherId: string; studentEmail: string; phone: string; course: string; credits: number | null };

export async function saveMyDetails(id: string, v: MyDetails) {
  return asResult(async () => {
    const { internship: i } = await internAs(id, ["intern", "owner"]);
    if (i.studentSignedAt) throw new Error("Your contract is already signed. Ask ARRAE if something needs changing.");
    if (i.school === "fiu") {
      if (!/^\d{7}$/.test(v.pantherId.trim())) throw new Error("Your Panther ID is the 7-digit number on your FIU card");
      if (!isEmail(v.studentEmail.trim())) throw new Error("Type your FIU email address");
      if (!COURSES.some((c) => c.id === v.course)) throw new Error("Pick your course");
      if (!CREDIT_OPTIONS.some((c) => c.credits === v.credits)) throw new Error("Pick how many credits you're taking");
    }
    if (v.phone.replace(/\D/g, "").length < 10) throw new Error("Type your phone number");
    await db
      .update(s.internships)
      .set({
        pantherId: clip(v.pantherId, 20),
        studentEmail: clip(v.studentEmail, 200)?.toLowerCase() ?? null,
        phone: clip(v.phone, 40),
        course: v.course || null,
        credits: v.credits,
        detailsAt: new Date(),
      })
      .where(eq(s.internships.id, id));
    refresh(id);
  });
}

export async function signContractAsIntern(id: string, signature: string) {
  return asResult(async () => {
    const { internship: i } = await internAs(id, ["intern"]);
    if (!i.detailsAt) throw new Error("Fill in your details first");
    const sig = cleanSignature(signature);
    if (!sig) throw new Error("Draw your signature first");
    await db.update(s.internships).set({ studentSignature: sig, studentSignedAt: new Date() }).where(eq(s.internships.id, id));
    await notifyEmail(arraeRecipients(), {
      subject: `${i.name} signed their FIU internship contract`,
      heading: "Ready for your signature",
      body: `${i.name} filled in their FIU details and signed the internship contract for ${i.semester}.\n\nOpen their page, check the details and duties, and sign as the supervisor. Then download the contract for FIU.`,
      buttonLabel: "Review and sign",
      buttonUrl: internUrl(i, "staff"),
    });
    refresh(id);
  });
}

export async function saveJournal(id: string, weekStart: string, body: string) {
  return asResult(async () => {
    await internAs(id, ["intern"]);
    if (!isDate(weekStart) || weekOf(weekStart) !== weekStart) throw new Error("Unknown week");
    const text = body.trim().slice(0, 8000);
    if (!text) {
      await db.delete(s.internJournal).where(and(eq(s.internJournal.internshipId, id), eq(s.internJournal.weekStart, weekStart)));
    } else
      await db
        .insert(s.internJournal)
        .values({ internshipId: id, weekStart, body: text })
        .onConflictDoUpdate({ target: [s.internJournal.internshipId, s.internJournal.weekStart], set: { body: text, updatedAt: new Date() } });
    refresh(id);
  });
}

export async function saveFinalReport(id: string, text: string, finished: boolean) {
  return asResult(async () => {
    const { internship: i } = await internAs(id, ["intern"]);
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    if (finished && i.school === "fiu" && words < 500) throw new Error(`FIU asks for at least 500 words. You have ${words}.`);
    await db
      .update(s.internships)
      .set({ finalReport: clip(text, 40000), finalReportAt: finished ? new Date() : null })
      .where(eq(s.internships.id, id));
    if (finished && !i.finalReportAt)
      await notifyEmail(overseers(i), {
        subject: `${i.name} finished their final report`,
        body: `${i.name} marked their final report (${words} words) as finished.`,
        buttonLabel: "Read it",
        buttonUrl: internUrl(i, "staff", "packet"),
      });
    refresh(id);
  });
}

/* ---------------- The board ---------------- */

async function cardAccess(cardId: string) {
  const [c] = await db.select().from(s.internCards).where(eq(s.internCards.id, cardId));
  if (!c) throw new Error("That card no longer exists");
  const a = await internAs(c.internshipId, ["owner", "manager", "intern"]);
  return { ...a, card: c };
}

const whoName = async (email: string) => {
  const [m] = await db.select({ name: s.teamMembers.name }).from(s.teamMembers).where(eq(s.teamMembers.email, email));
  return m?.name?.split(/\s+/)[0] || (adminEmails().includes(email) ? "ARRAE" : email);
};

/** Tells the other side about something on a card. Never throws. */
async function tell(i: Internship, from: string, card: { title: string }, subject: string, body: string) {
  const toIntern = from !== i.email;
  const to = toIntern ? [i.email] : overseers(i);
  await notifyEmail(
    to.filter((e) => e !== from),
    { subject, body: `${body}\n\nCard: "${card.title}"`, buttonLabel: "Open the board", buttonUrl: internUrl(i, toIntern ? "intern" : "staff", "board") },
  );
}

export type CardInput = { title: string; description: string; dueDate: string | null; checklist: { text: string; done: boolean }[] };

export async function saveCard(internshipId: string, cardId: string | null, v: CardInput) {
  return asResult(async () => {
    const { internship: i, email, role } = await internAs(internshipId, ["owner", "manager", "intern"]);
    const title = v.title.trim().slice(0, 200);
    if (!title) throw new Error("Give the card a title");
    if (v.dueDate && !isDate(v.dueDate)) throw new Error("Pick a due date");
    const checklist = (v.checklist ?? []).map((c) => ({ text: String(c.text).trim().slice(0, 300), done: !!c.done })).filter((c) => c.text).slice(0, 50);
    const fields = { title, description: clip(v.description, 8000), dueDate: v.dueDate || null, checklist, updatedAt: new Date() };
    if (cardId) {
      const { card } = await cardAccess(cardId);
      if (card.internshipId !== internshipId) throw new Error("That card belongs to someone else");
      const dueChanged = card.dueDate !== fields.dueDate;
      await db
        .update(s.internCards)
        .set({ ...fields, ...(dueChanged ? { remindedSoonAt: null, remindedDueAt: null, remindedLateAt: null } : {}) })
        .where(eq(s.internCards.id, cardId));
      if (dueChanged && role !== "intern" && fields.dueDate)
        await tell(i, email, fields, `New due date: ${title}`, `The due date is now ${dayLong(fields.dueDate)}.`);
    } else {
      const [{ top }] = await db.select({ top: max(s.internCards.sort) }).from(s.internCards).where(eq(s.internCards.internshipId, internshipId));
      await db.insert(s.internCards).values({ id: newId("card"), internshipId, ...fields, sort: (top ?? 0) + 1, createdBy: email });
      if (role !== "intern")
        await tell(
          i,
          email,
          fields,
          `New task: ${title}`,
          `${await whoName(email)} added a task to your board${fields.dueDate ? `, due ${dayLong(fields.dueDate)}` : ""}.${fields.description ? `\n\n${fields.description}` : ""}`,
        );
    }
    refresh(internshipId);
  });
}

export async function toggleChecklistItem(cardId: string, index: number, done: boolean) {
  return asResult(async () => {
    const { card } = await cardAccess(cardId);
    const list = [...card.checklist];
    if (!list[index]) throw new Error("That step no longer exists");
    list[index] = { ...list[index], done };
    await db.update(s.internCards).set({ checklist: list, updatedAt: new Date() }).where(eq(s.internCards.id, cardId));
    refresh(card.internshipId);
  });
}

/**
 * Moves a card. The intern moves between To do, In progress and Submitted; only ARRAE or
 * the manager can mark it Done (approve) or send it back from Submitted.
 */
export async function moveCard(cardId: string, status: CardStatus, comment?: string) {
  return asResult(async () => {
    const { card, internship: i, email, role } = await cardAccess(cardId);
    if (!CARD_STATUSES.some((x) => x.id === status)) throw new Error("Unknown column");
    if (card.status === status) return;
    if (role === "intern" && (status === "done" || card.status === "done")) throw new Error("ARRAE or your manager marks a card Done after reviewing it");
    const now = new Date();
    await db
      .update(s.internCards)
      .set({
        status,
        updatedAt: now,
        submittedAt: status === "review" ? now : card.submittedAt,
        doneAt: status === "done" ? now : null,
      })
      .where(eq(s.internCards.id, cardId));
    const note = comment?.trim().slice(0, 4000);
    if (note) await db.insert(s.internComments).values({ id: newId("cmt"), cardId, author: email, body: note });
    const who = await whoName(email);
    if (status === "review") await tell(i, email, card, `Submitted for review: ${card.title}`, `${who} submitted this for your review.${note ? `\n\n"${note}"` : ""}`);
    else if (status === "done" && role !== "intern") await tell(i, email, card, `Approved: ${card.title}`, `${who} approved your work. Nice job!${note ? `\n\n"${note}"` : ""}`);
    else if (card.status === "review" && role !== "intern")
      await tell(i, email, card, `Sent back: ${card.title}`, `${who} sent this back for a few changes.${note ? `\n\n"${note}"` : ""}`);
    refresh(i.id);
  });
}

export async function deleteCard(cardId: string) {
  return asResult(async () => {
    const { card, role, email } = await cardAccess(cardId);
    if (role === "intern" && card.createdBy !== email) throw new Error("Only ARRAE or your manager can delete this card");
    const files = await db.select({ p: s.internFiles.storagePath }).from(s.internFiles).where(eq(s.internFiles.cardId, cardId));
    await db.delete(s.internCards).where(eq(s.internCards.id, cardId));
    const paths = files.map((f) => f.p).filter((p): p is string => !!p);
    if (paths.length) await supabaseAdmin().storage.from(IMAGE_BUCKET).remove(paths).catch(() => undefined);
    refresh(card.internshipId);
  });
}

export async function addComment(cardId: string, body: string) {
  return asResult(async () => {
    const { card, internship: i, email } = await cardAccess(cardId);
    const text = body.trim().slice(0, 4000);
    if (!text) throw new Error("Write a comment first");
    await db.insert(s.internComments).values({ id: newId("cmt"), cardId, author: email, body: text });
    await tell(i, email, card, `New comment: ${card.title}`, `${await whoName(email)} wrote:\n\n"${text}"`);
    refresh(i.id);
  });
}

export async function prepareCardUpload(cardId: string, fileName: string, size: number) {
  return asResult(async () => {
    const { card } = await cardAccess(cardId);
    return slot(`interns/${card.internshipId}/files`, fileName, size);
  });
}

export async function addCardFile(cardId: string, v: { path?: string; url?: string; fileName: string; contentType?: string | null; sizeBytes?: number | null }) {
  return asResult(async () => {
    const { card, email } = await cardAccess(cardId);
    let url: string | null = null;
    if (v.path) {
      if (!v.path.startsWith(`interns/${card.internshipId}/files/`)) throw new Error("That upload doesn't belong to this board");
    } else {
      url = (v.url ?? "").trim();
      if (!/^https?:\/\/\S+$/i.test(url)) throw new Error("Paste a full link, starting with https://");
    }
    await db.insert(s.internFiles).values({
      id: newId("ifile"),
      internshipId: card.internshipId,
      cardId,
      storagePath: v.path ?? null,
      url,
      fileName: (v.fileName || url || "file").trim().slice(0, 200),
      contentType: v.contentType?.slice(0, 120) ?? null,
      sizeBytes: v.sizeBytes ?? null,
      uploadedBy: email,
    });
    await db.update(s.internCards).set({ updatedAt: new Date() }).where(eq(s.internCards.id, cardId));
    refresh(card.internshipId);
  });
}

export async function setWorkSample(fileId: string, on: boolean) {
  return asResult(async () => {
    const [f] = await db.select().from(s.internFiles).where(eq(s.internFiles.id, fileId));
    if (!f) throw new Error("That file no longer exists");
    await internAs(f.internshipId, ["owner", "manager", "intern"]);
    await db.update(s.internFiles).set({ workSample: on }).where(eq(s.internFiles.id, fileId));
    refresh(f.internshipId);
  });
}

export async function deleteCardFile(fileId: string) {
  return asResult(async () => {
    const [f] = await db.select().from(s.internFiles).where(eq(s.internFiles.id, fileId));
    if (!f) return;
    const { role, email } = await internAs(f.internshipId, ["owner", "manager", "intern"]);
    if (role === "intern" && f.uploadedBy !== email) throw new Error("You can only delete your own uploads");
    await db.delete(s.internFiles).where(eq(s.internFiles.id, fileId));
    if (f.storagePath) await supabaseAdmin().storage.from(IMAGE_BUCKET).remove([f.storagePath]).catch(() => undefined);
    refresh(f.internshipId);
  });
}

/** Copies the duties and every card (as fresh To do cards, without dates) from an earlier internship. */
export async function copyFromInternship(targetId: string, sourceId: string) {
  return asResult(async () => {
    const { email } = await internAs(targetId, ["owner"]);
    await internAs(sourceId, ["owner"]);
    const [src] = await db.select().from(s.internships).where(eq(s.internships.id, sourceId));
    const cards = await db.select().from(s.internCards).where(eq(s.internCards.internshipId, sourceId));
    const [tgt] = await db.select().from(s.internships).where(eq(s.internships.id, targetId));
    if (!tgt.duties && src?.duties) await db.update(s.internships).set({ duties: src.duties }).where(eq(s.internships.id, targetId));
    if (cards.length)
      await db.insert(s.internCards).values(
        cards.map((c, n) => ({
          id: newId("card"),
          internshipId: targetId,
          title: c.title,
          description: c.description,
          checklist: c.checklist.map((x) => ({ ...x, done: false })),
          sort: n + 1,
          createdBy: email,
        })),
      );
    refresh(targetId);
    return { copied: cards.length };
  });
}

/** Team members someone could pick as a manager (for the Add intern form). */
export async function teamForManager() {
  await requireTeam();
  const rows = await db.select().from(s.teamMembers).where(isNull(s.teamMembers.revokedAt));
  const interns = new Set(
    (await db.select({ e: s.internships.email }).from(s.internships).where(isNull(s.internships.endedAt))).map((r) => r.e),
  );
  return rows.filter((r) => !interns.has(r.email)).map((r) => ({ email: r.email, name: r.name ?? r.email }));
}

export async function cardsByIds(ids: string[]) {
  if (!ids.length) return [];
  return db.select({ id: s.internCards.id, title: s.internCards.title }).from(s.internCards).where(inArray(s.internCards.id, ids));
}
