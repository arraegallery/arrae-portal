import { readFile } from "node:fs/promises";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { db, schema as s } from "@/db";
import { IMAGE_BUCKET } from "./images";
import { COURSES } from "./intern-kinds";
import { dayShort, getSupervisor, hoursProgress, internName, weekOf, type Internship, type Supervisor } from "./interns";
import { supabaseAdmin } from "./supabase/server";
import { clock, hoursLabel } from "./schedule";
import { fileStore } from "./object-store";
import { mapForm, type FormMap, type Spot, type TextKey } from "./intern-form-fill";

/**
 * FIU's own fillable internship contract (Department of Art + Art History, "Updated 07/2026"),
 * filled in from the portal, and the end-of-semester packet built around it.
 */

const TEMPLATE_KEY = "intern_fiu_template"; // app_settings: storage path of a newer FIU form, uploaded in Settings

async function templateBytes(): Promise<Uint8Array> {
  const [row] = await db.select().from(s.appSettings).where(eq(s.appSettings.key, TEMPLATE_KEY));
  if (row?.value) {
    const { data } = await fileStore().download(row.value);
    if (data) return new Uint8Array(await data.arrayBuffer());
  }
  return readFile(path.join(process.cwd(), "src/lib/fiu/fiu-internship-contract.pdf"));
}

export async function saveTemplatePath(storagePath: string | null) {
  if (!storagePath) {
    await db.delete(s.appSettings).where(eq(s.appSettings.key, TEMPLATE_KEY));
    return;
  }
  await db.insert(s.appSettings).values({ key: TEMPLATE_KEY, value: storagePath }).onConflictDoUpdate({ target: s.appSettings.key, set: { value: storagePath } });
}

export async function templateInfo() {
  const [row] = await db.select().from(s.appSettings).where(eq(s.appSettings.key, TEMPLATE_KEY));
  return { custom: !!row?.value };
}

/** The standard PDF fonts only cover basic Latin, so swap curly quotes and drop anything else they can't draw. */
const pdfSafe = (t: string) =>
  t
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[•]/g, "-")
    .replace(/·/g, "|")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E\n]/g, "");

const usDate = (d: Date | null | undefined) =>
  d ? d.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "2-digit", day: "2-digit", year: "numeric" }) : "";
const NY = (d: Date) => d.toLocaleString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const out: string[] = [];
  for (const para of pdfSafe(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

type Rect = { x: number; y: number; width: number; height: number };

/** The duties box: the description, then the key responsibilities and learning outcomes. */
export function dutiesText(i: Pick<Internship, "duties" | "plan">) {
  const desc = (i.duties ?? "").trim();
  const items = (i.plan ?? []).map((p) => p.text.trim()).filter(Boolean);
  // Older internships kept one duty per line with no plan: print those as a list.
  const descLines = desc.split("\n").map((l) => l.trim()).filter(Boolean);
  const asList = !items.length && descLines.length > 1 && descLines.every((l) => l.length < 160);
  const body = asList ? descLines.map((l) => `- ${l.replace(/^[-•*]\s*/, "")}`).join("\n") : desc;
  return [body, items.length ? `Key responsibilities and learning outcomes:\n${items.map((t) => `- ${t}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
}

/** Writes text into a box, shrinking it to fit. Returns the text when it still didn't fit (it continues on an extra page). */
function drawInBox(page: PDFPage, rect: Rect, text: string, font: PDFFont, maxSize = 10) {
  if (!text.trim()) return "";
  const ink = rgb(0.08, 0.08, 0.08);
  const pad = 4;
  let size = maxSize;
  let lines = wrap(text, font, size, rect.width - 2 * pad);
  while (size > 6 && lines.length * size * 1.25 > rect.height - 2 * pad) {
    size -= 0.5;
    lines = wrap(text, font, size, rect.width - 2 * pad);
  }
  const fit = Math.floor((rect.height - 2 * pad) / (size * 1.25));
  const shown = lines.length > fit ? lines.slice(0, Math.max(1, fit - 1)) : lines;
  let y = rect.y + rect.height - pad - size;
  for (const l of shown) {
    page.drawText(l, { x: rect.x + pad, y, size, font, color: ink });
    y -= size * 1.25;
  }
  if (lines.length > fit) {
    page.drawText("(continued on the attached page)", { x: rect.x + pad, y, size, font, color: ink });
    return text;
  }
  return "";
}

async function storedBytes(p: string) {
  const { data } = await fileStore().download(p);
  return data ? new Uint8Array(await data.arrayBuffer()) : null;
}

/** Which form this intern's contract is filled on. */
async function contractSource(i: Internship): Promise<{ bytes: Uint8Array; kind: "fillable" | "printed"; map?: FormMap }> {
  if (i.ownContractPath) {
    const bytes = await storedBytes(i.ownContractPath);
    if (bytes) {
      try {
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const names = doc.getForm().getFields().map((f) => f.getName());
        if (names.includes("Student Name")) return { bytes, kind: "fillable" };
        const map = await mapForm(bytes);
        if (map.found >= 4) return { bytes, kind: "printed", map };
      } catch {
        /* unreadable: use the standard form */
      }
    }
  }
  return { bytes: await templateBytes(), kind: "fillable" };
}

/** What the portal can fill on an uploaded contract, in plain words (shown to ARRAE and the intern). */
export async function describeUploadedForm(bytes: Uint8Array) {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (doc.getForm().getFields().some((f) => f.getName() === "Student Name")) return { ok: true, note: "Fillable FIU form: the portal fills it in." };
    const map = await mapForm(bytes);
    if (map.found < 4) return { ok: false, note: "The portal couldn't find the blanks on this form, so it uses FIU Art + Art History's standard contract instead." };
    const parts = [
      Object.keys(map.text).length ? `${Object.keys(map.text).length} blanks` : null,
      map.duties ? "the duties box" : null,
      map.supervisorSig || map.studentSig ? "the signature lines" : null,
      map.evaluation ? "the evaluation" : null,
    ].filter(Boolean);
    return { ok: true, note: `The portal fills ${parts.join(", ")} on this form.` };
  } catch {
    return { ok: false, note: "That file isn't a readable PDF, so the portal uses FIU Art + Art History's standard contract instead." };
  }
}

/** Fills the contract. `evaluation: false` leaves the evaluation out (the intern's copy). */
async function filledContract(i: Internship, sup: Supervisor, opts: { evaluation: boolean }, override?: Uint8Array) {
  const src = override ? { bytes: override, kind: "printed" as const, map: await mapForm(override) } : await contractSource(i);
  const pdf = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
  const form = pdf.getForm();
  const helv = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const ink = rgb(0.08, 0.08, 0.08);
  const duties = dutiesText(i);
  const evalText = opts.evaluation ? (i.evaluation ?? "").trim() : "";
  let dutiesOverflow = "";
  let evalOverflow = "";

  const signatureAt = async (page: PDFPage, x: number, bottom: number, maxW: number, maxH: number, dataUrl: string | null | undefined) => {
    if (!dataUrl) return;
    const png = await pdf.embedPng(Buffer.from(dataUrl.split(",")[1], "base64"));
    const scale = Math.min(maxW / png.width, maxH / png.height);
    page.drawImage(png, { x, y: bottom, width: png.width * scale, height: png.height * scale });
  };

  if (src.kind === "printed" && src.map) {
    // A department form that isn't fillable: write next to its printed labels.
    const m = src.map;
    const values: Record<TextKey, string | null | undefined> = {
      name: i.name,
      pantherId: i.pantherId,
      studentEmail: i.studentEmail || i.email,
      phone: i.phone,
      semester: i.semester,
      course: i.course,
      institution: sup.institution,
      address: sup.address,
      supName: sup.name,
      supTitle: sup.title,
      supPhone: sup.phone,
      supEmail: sup.email,
    };
    for (const [k, spot] of Object.entries(m.text) as [TextKey, Spot][]) {
      const v = pdfSafe(values[k] ?? "");
      if (!v || !pages[spot.page]) continue;
      let size = 10;
      while (size > 6.5 && helv.widthOfTextAtSize(v, size) > spot.width) size -= 0.5;
      let out = v;
      while (out.length > 1 && helv.widthOfTextAtSize(out, size) > spot.width) out = out.slice(0, -1);
      pages[spot.page].drawText(out, { x: spot.x, y: spot.y, size, font: helv, color: ink });
    }
    if (m.duties && pages[m.duties.page]) dutiesOverflow = drawInBox(pages[m.duties.page], m.duties, duties, helv, 10);
    const sign = async (spot: FormMap["supervisorSig"], sig: string | null | undefined, at: Date | null | undefined) => {
      if (!spot || !pages[spot.page] || !sig) return;
      await signatureAt(pages[spot.page], spot.x, spot.y, Math.max(40, spot.width), 26, sig);
      if (spot.date && at) pages[spot.page].drawText(usDate(at), { x: spot.date.x, y: spot.date.y, size: 10, font: helv, color: ink });
    };
    await sign(m.supervisorSig, i.supervisorSignature, i.supervisorSignedAt);
    await sign(m.studentSig, i.studentSignature, i.studentSignedAt);
    if (evalText && m.evaluation && pages[m.evaluation.page]) {
      evalOverflow = drawInBox(pages[m.evaluation.page], m.evaluation, evalText, helv, 10.5);
      if (i.evaluationSignedAt) await sign(m.evaluationSig, i.evaluationSignature, i.evaluationSignedAt);
    } else if (evalText) evalOverflow = evalText;
    try {
      form.flatten();
    } catch {
      /* no form */
    }
  } else {
    // FIU Art + Art History's fillable form (or a fillable department form with the same field names).
    const fieldRect = (name: string): { page: PDFPage; rect: Rect } | null => {
      try {
        const f = form.getField(name);
        const w = f.acroField.getWidgets()[0];
        const pRef = w.P();
        const page = pages.find((p) => p.ref === pRef) ?? pages[name.endsWith("_2") || name === "Date_5" || name.startsWith("Internship Supervisors") ? 1 : 0];
        return { page, rect: w.getRectangle() };
      } catch {
        return null;
      }
    };
    const setText = (name: string, value: string | null | undefined) => {
      try {
        const f = form.getTextField(name);
        f.setFontSize(name === "Institution Address" ? 8 : 10);
        f.setText(pdfSafe(value ?? ""));
      } catch {
        // A newer FIU form may rename a field; leave it blank rather than fail.
      }
    };
    const drawBox = (name: string, text: string, maxSize = 10) => {
      const at = fieldRect(name);
      return at ? drawInBox(at.page, at.rect, text, helv, maxSize) : text;
    };
    const drawSignature = async (name: string, dataUrl: string | null | undefined) => {
      const at = fieldRect(name);
      if (!at || !dataUrl) return;
      await signatureAt(at.page, at.rect.x + 4, at.rect.y - 2, at.rect.width - 8, at.rect.height + 10, dataUrl);
    };

    // Course and credits
    if (i.course && COURSES.some((c) => c.id === i.course)) {
      try {
        form.getCheckBox(i.course).check();
      } catch {
        /* field missing on a newer form */
      }
    }
    const creditField = i.credits === 0 ? "undefined" : i.credits === 3 ? "undefined_2" : i.credits === 6 ? "undefined_3" : null;
    if (creditField) setText(creditField, "X");

    setText("Student Name", i.name);
    setText("Panther ID", i.pantherId);
    setText("Student Email", i.studentEmail || i.email);
    setText("Internship Semester", i.semester);
    setText("Institution", sup.institution);
    setText("Institution Address", sup.address);
    setText("Supervisor Name", sup.name);
    setText("Supervisor Job Title", sup.title);
    setText("Phone", sup.phone);
    setText("Email", sup.email);
    dutiesOverflow = drawBox("Brief description of the internship duties  responsibilitiesRow1", duties, 10);
    setText("Date", usDate(i.supervisorSignedAt));
    setText("Date_2", usDate(i.studentSignedAt));
    await drawSignature("Supervisor Signature", i.supervisorSignature);
    await drawSignature("Student Signature", i.studentSignature);

    if (evalText) {
      evalOverflow = drawBox("Internship Supervisors EvaluationRow1", evalText, 10.5);
      if (i.evaluationSignedAt) {
        await drawSignature("Supervisor Signature_2", i.evaluationSignature);
        setText("Date_5", usDate(i.evaluationSignedAt));
      }
    }
    form.flatten();
  }

  // Anything too long for the form's boxes continues on an extra page after the form.
  for (const [title, text] of [
    ["Brief description of the internship duties & responsibilities (continued)", dutiesOverflow],
    ["Internship Supervisor's Evaluation (continued)", evalOverflow],
  ] as const) {
    if (!text) continue;
    const w = new Writer(pdf, helv, await pdf.embedFont(StandardFonts.HelveticaBold));
    w.heading(title);
    w.para(text);
  }
  return pdf;
}

/** Writes flowing text onto letter-size pages. */
class Writer {
  W = 612;
  H = 792;
  M = 54;
  page: PDFPage;
  y: number;
  constructor(
    public pdf: PDFDocument,
    public font: PDFFont,
    public bold: PDFFont,
  ) {
    this.page = pdf.addPage([this.W, this.H]);
    this.y = this.H - this.M;
  }
  newPage() {
    this.page = this.pdf.addPage([this.W, this.H]);
    this.y = this.H - this.M;
  }
  ensure(h: number) {
    if (this.y - h < this.M) this.newPage();
  }
  text(t: string, o: { size?: number; bold?: boolean; color?: [number, number, number]; gap?: number; indent?: number } = {}) {
    const size = o.size ?? 10.5;
    const font = o.bold ? this.bold : this.font;
    const x = this.M + (o.indent ?? 0);
    for (const line of wrap(t, font, size, this.W - this.M - x)) {
      this.ensure(size * 1.4);
      this.page.drawText(line, { x, y: this.y - size, size, font, color: rgb(...(o.color ?? [0.1, 0.1, 0.1])) });
      this.y -= size * 1.4;
    }
    this.y -= o.gap ?? 6;
  }
  heading(t: string) {
    this.ensure(60);
    this.text(t, { size: 16, bold: true, gap: 10 });
  }
  sub(t: string) {
    this.ensure(40);
    this.text(t, { size: 12, bold: true, gap: 4 });
  }
  para(t: string) {
    for (const p of t.trim().split(/\n\s*\n/)) this.text(p, { gap: 8 });
  }
  muted(t: string, size = 9) {
    this.text(t, { size, color: [0.42, 0.42, 0.42], gap: 4 });
  }
  row(cols: { text: string; x: number; width: number; bold?: boolean; right?: boolean }[], size = 9) {
    const lines = cols.map((c) => wrap(c.text, c.bold ? this.bold : this.font, size, c.width));
    const h = Math.max(...lines.map((l) => l.length)) * size * 1.3 + 4;
    this.ensure(h);
    cols.forEach((c, n) => {
      const font = c.bold ? this.bold : this.font;
      lines[n].forEach((l, k) => {
        const w = font.widthOfTextAtSize(l, size);
        this.page.drawText(l, { x: this.M + c.x + (c.right ? c.width - w : 0), y: this.y - size - k * size * 1.3, size, font, color: rgb(0.1, 0.1, 0.1) });
      });
    });
    this.y -= h;
    this.page.drawLine({ start: { x: this.M, y: this.y + 2 }, end: { x: this.W - this.M, y: this.y + 2 }, thickness: 0.3, color: rgb(0.8, 0.8, 0.8) });
  }
}

/** For checking how a department's printed form comes out (scripts and tests). */
export async function contractOnForm(i: Internship, form: Uint8Array, copy: "owner" | "intern") {
  return (await filledContract(i, await getSupervisor(), { evaluation: copy === "owner" }, form)).save();
}

/** Just FIU's contract (2 pages). The owner copy includes the evaluation. */
export async function contractPdf(i: Internship, copy: "owner" | "intern") {
  const pdf = await filledContract(i, await getSupervisor(), { evaluation: copy === "owner" });
  pdf.setTitle(`Internship contract - ${i.name}`);
  pdf.setAuthor("ARRAE Gallery");
  return pdf.save();
}

const download = storedBytes;

/**
 * The whole end-of-semester packet: FIU's contract (with the evaluation on the owner copy),
 * then the hours log, journal, examples of work and final report.
 */
export async function packetPdf(i: Internship, copy: "owner" | "intern") {
  const sup = await getSupervisor();
  const pdf = await filledContract(i, sup, { evaluation: copy === "owner" });
  pdf.setTitle(`Internship packet - ${i.name} - ${i.semester}`);
  pdf.setAuthor("ARRAE Gallery");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // FIU's fully signed copy, if it was uploaded, right after the filled form.
  if (i.fiuSignedPath) {
    const bytes = await download(i.fiuSignedPath);
    if (bytes) {
      try {
        const signed = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const pages = await pdf.copyPages(signed, signed.getPageIndices());
        pages.forEach((p) => pdf.addPage(p));
      } catch {
        /* not a readable PDF: skip it */
      }
    }
  }

  const [progress, cards, files, journal] = await Promise.all([
    hoursProgress(i),
    db.select().from(s.internCards).where(eq(s.internCards.internshipId, i.id)),
    db.select().from(s.internFiles).where(eq(s.internFiles.internshipId, i.id)).orderBy(asc(s.internFiles.createdAt)),
    db.select().from(s.internJournal).where(eq(s.internJournal.internshipId, i.id)).orderBy(asc(s.internJournal.weekStart)),
  ]);
  const cardTitle = new Map(cards.map((c) => [c.id, c.title]));

  // 1. Log of hours
  const w = new Writer(pdf, font, bold);
  w.heading("1. Log of hours");
  w.text(`${i.name} · ${i.semester} · ${sup.institution}`, { gap: 2 });
  w.muted(`${dayShort(i.startDate)} to ${dayShort(i.endDate)}. Required: ${fmt(progress.required)} hours. Logged: ${fmt(progress.logged)} hours.`, 10);
  w.y -= 6;
  const cols = (d: string, t: string, h: string, what: string, b = false) =>
    w.row(
      [
        { text: d, x: 0, width: 70, bold: b },
        { text: t, x: 74, width: 96, bold: b },
        { text: h, x: 172, width: 38, bold: b, right: true },
        { text: what, x: 220, width: 284, bold: b },
      ],
      8.5,
    );
  cols("Date", "Time", "Hours", "What I did", true);
  let week = "";
  let weekMin = 0;
  const flushWeek = () => {
    if (week) w.muted(`Week of ${dayShort(week)}: ${hoursLabel(weekMin)}`, 8.5);
  };
  for (const l of progress.logs) {
    const wk = weekOf(l.date);
    if (wk !== week) {
      flushWeek();
      week = wk;
      weekMin = 0;
    }
    weekMin += l.minutes;
    const what = [l.note, l.cardId && cardTitle.get(l.cardId) ? `(Task: ${cardTitle.get(l.cardId)})` : null].filter(Boolean).join(" ");
    cols(new Date(`${l.date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "2-digit", day: "2-digit", year: "numeric" }), `${clock(l.startTime)}-${clock(l.endTime)}`, String(Math.round((l.minutes / 60) * 100) / 100), what || "-");
  }
  flushWeek();
  if (!progress.logs.length) w.muted("No hours logged yet.");
  w.y -= 6;
  w.text(`Total: ${fmt(progress.logged)} of ${fmt(progress.required)} required hours.`, { bold: true });

  // 2. Journal
  w.newPage();
  w.heading("2. Journal");
  w.muted("Weekly reflections on tasks and accomplishments, with the work logged each day of that week.", 9.5);
  const weeks = new Set([...journal.map((j) => j.weekStart), ...progress.logs.map((l) => weekOf(l.date))]);
  if (!weeks.size) w.muted("No journal entries yet.");
  for (const wk of [...weeks].sort()) {
    w.sub(`Week of ${new Date(`${wk}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" })}`);
    const j = journal.find((x) => x.weekStart === wk);
    if (j) w.para(j.body);
    for (const l of progress.logs.filter((x) => weekOf(x.date) === wk && x.note))
      w.text(`${new Date(`${l.date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })}: ${l.note}`, { size: 9, color: [0.35, 0.35, 0.35], gap: 2, indent: 10 });
    w.y -= 6;
  }

  // 3. Examples of work
  w.newPage();
  w.heading("3. Examples of work completed");
  const samples = files.filter((f) => f.workSample);
  if (!samples.length) w.muted("No work samples starred yet.");
  for (const f of samples) {
    const card = f.cardId ? cardTitle.get(f.cardId) : null;
    w.sub(f.url ? f.fileName : f.fileName.replace(/\.[^.]+$/, ""));
    if (card) w.muted(`Task: ${card}`);
    if (f.url) {
      w.text(f.url, { size: 9.5, color: [0.1, 0.2, 0.6] });
      continue;
    }
    const isImg = /^image\/(png|jpe?g)$/i.test(f.contentType ?? "") && (f.sizeBytes ?? 0) < 12_000_000;
    const bytes = isImg && f.storagePath ? await download(f.storagePath) : null;
    if (bytes) {
      try {
        const img = /png/i.test(f.contentType!) ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        const maxW = w.W - 2 * w.M, maxH = 420;
        const sc = Math.min(maxW / img.width, maxH / img.height, 1);
        w.ensure(img.height * sc + 10);
        w.page.drawImage(img, { x: w.M, y: w.y - img.height * sc, width: img.width * sc, height: img.height * sc });
        w.y -= img.height * sc + 14;
        continue;
      } catch {
        /* fall through to the file name */
      }
    }
    w.muted(`File: ${f.fileName}${f.sizeBytes ? ` (${Math.max(1, Math.round(f.sizeBytes / 1000))} KB)` : ""}. Attach it with the packet if FIU needs the original.`);
  }

  // 4. Final report
  w.newPage();
  w.heading("4. Final report");
  if (i.finalReport?.trim()) {
    w.muted(`${internName(i)}'s summary of the internship experience · ${i.finalReport.trim().split(/\s+/).length} words${i.finalReportAt ? ` · finished ${NY(i.finalReportAt)}` : " · draft"}`);
    w.y -= 4;
    w.para(i.finalReport);
  } else w.muted("Not written yet.");

  if (copy === "owner") {
    w.newPage();
    w.heading("5. Supervisor evaluation");
    w.muted("The evaluation is on page 2 of FIU's contract at the front of this packet.", 10);
    if (i.evaluationSignedAt) w.muted(`Signed by ${sup.name}, ${sup.title}, ${NY(i.evaluationSignedAt)}.`, 10);
  }
  return pdf.save();
}

const fmt = (h: number) => (Math.round(h * 10) / 10).toString();
