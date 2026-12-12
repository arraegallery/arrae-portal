import { getDocumentProxy } from "unpdf";

/**
 * Finds the blanks on a department's own internship contract that isn't a fillable PDF
 * (for example FIU's "GRA 4940 Graphic Design Internship Contract"): it reads where each
 * printed label sits ("Student Name:", "Panther ID:", "Signature of Student: ____") and
 * returns the spot right after it, so the portal can write the answer there.
 */

export type Spot = { page: number; x: number; y: number; width: number };
export type Box = { page: number; x: number; y: number; width: number; height: number };
export type FormMap = {
  text: Partial<Record<TextKey, Spot>>;
  duties?: Box;
  evaluation?: Box;
  supervisorSig?: Spot & { date?: Spot };
  studentSig?: Spot & { date?: Spot };
  evaluationSig?: Spot & { date?: Spot };
  found: number;
};
export type TextKey =
  | "name"
  | "pantherId"
  | "studentEmail"
  | "phone"
  | "semester"
  | "course"
  | "institution"
  | "address"
  | "supName"
  | "supTitle"
  | "supPhone"
  | "supEmail";

type Part = { x: number; w: number; str: string; start: number };
type Line = { page: number; y: number; parts: Part[]; text: string; x0: number; x1: number };

async function readLines(bytes: Uint8Array) {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const lines: Line[] = [];
  const sizes: { w: number; h: number }[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    sizes.push({ w: vp.width, h: vp.height });
    const tc = await page.getTextContent();
    const items = (tc.items as { str?: string; transform?: number[]; width?: number }[])
      .filter((it) => it.str && it.str.trim() && it.transform)
      .map((it) => ({ x: it.transform![4], y: it.transform![5], w: it.width ?? 0, str: it.str! }));
    const rows: { y: number; items: typeof items }[] = [];
    for (const it of items) {
      const row = rows.find((r) => Math.abs(r.y - it.y) < 2.5);
      if (row) row.items.push(it);
      else rows.push({ y: it.y, items: [it] });
    }
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let text = "";
      const parts: Part[] = [];
      for (const it of r.items) {
        const prev = parts[parts.length - 1];
        if (prev && it.x - (prev.x + prev.w) > 1.5) text += " ";
        parts.push({ x: it.x, w: it.w, str: it.str, start: text.length });
        text += it.str;
      }
      lines.push({ page: p - 1, y: r.y, parts, text, x0: parts[0].x, x1: parts[parts.length - 1].x + parts[parts.length - 1].w });
    }
  }
  // Top of the page first, then left to right.
  lines.sort((a, b) => a.page - b.page || b.y - a.y || a.x0 - b.x0);
  return { lines, sizes };
}

/** The x position of a character in a line (estimated inside a text run). */
function xAt(line: Line, idx: number) {
  const part = [...line.parts].reverse().find((p) => p.start <= idx) ?? line.parts[0];
  const within = Math.min(Math.max(idx - part.start, 0), part.str.length);
  return part.x + (part.str.length ? (part.w * within) / part.str.length : 0);
}

/** Where the next printed thing on the line starts after x (or the right margin). */
function nextX(line: Line, x: number, right: number) {
  const next = line.parts.find((p) => p.x > x + 2 && /\S/.test(p.str) && !/^_+$/.test(p.str.trim()));
  return next ? next.x - 6 : right;
}

const LABELS: { key: TextKey | "supPhone?" | "email?"; re: RegExp }[] = [
  { key: "name", re: /Student(?:['’]s)?\s*Name\s*:/i },
  { key: "pantherId", re: /Panther\s*ID\s*(?:#|No\.?|Number)?\s*:/i },
  { key: "semester", re: /(?:Internship\s+)?(?:Semester|Term)\s*:/i },
  { key: "course", re: /Course(?:\s*(?:#|No\.?|Number))?\s*:/i },
  { key: "institution", re: /(?:Institution|Organization|Company)(?:\s*Name)?\s*:/i },
  { key: "address", re: /Address\s*:/i },
  { key: "supName", re: /Supervisor(?:['’]s)?\s*Name\s*:/i },
  { key: "supTitle", re: /(?:Job\s+)?Title\s*:/i },
  { key: "supPhone?", re: /Phone(?:\s*(?:#|No\.?|Number))?\s*:/i },
  { key: "email?", re: /E-?\s?mail(?:\s*Address)?\s*:/i },
];

export async function mapForm(bytes: Uint8Array): Promise<FormMap> {
  const { lines, sizes } = await readLines(bytes);
  const out: FormMap = { text: {}, found: 0 };
  const supLine = lines.find((l) => /Supervisor(?:['’]s)?\s*Name\s*:/i.test(l.text));
  const isSupervisorPart = (l: Line) => !!supLine && l.page === supLine.page && l.y <= supLine.y + 1;

  for (const l of lines) {
    const right = sizes[l.page].w - Math.max(40, l.x0 - 10);
    for (const { key, re } of LABELS) {
      const g = new RegExp(re.source, "gi");
      let m: RegExpExecArray | null;
      while ((m = g.exec(l.text))) {
        // "Address:" inside "E-mail Address:" belongs to the email label.
        if (key === "address" && /mail\s*$/i.test(l.text.slice(0, m.index))) continue;
        const k: TextKey =
          key === "supPhone?" ? (isSupervisorPart(l) ? "supPhone" : "phone") : key === "email?" ? (isSupervisorPart(l) ? "supEmail" : "studentEmail") : key;
        if (out.text[k]) continue;
        const x = xAt(l, m.index + m[0].length) + 4;
        const width = nextX(l, x, right) - x;
        if (width < 20) continue;
        out.text[k] = { page: l.page, x, y: l.y + 1, width };
        out.found++;
      }
    }
  }

  // A blank area under a heading, down to the next printed line.
  const boxUnder = (re: RegExp): Box | undefined => {
    for (let idx = 0; idx < lines.length; idx++) {
      const head = lines[idx];
      if (!re.test(head.text)) continue;
      const below = lines.slice(idx + 1).find((l) => l.page === head.page && l.y < head.y - 4);
      const bottom = below ? below.y + 14 : 60;
      const top = head.y - 6;
      if (top - bottom < 30) continue;
      const x = head.x0 + 2;
      return { page: head.page, x, y: bottom, width: sizes[head.page].w - 2 * x, height: top - bottom };
    }
  };
  out.duties = boxUnder(/(?:description of the internship|duties\s*(?:&|and)\s*responsibilities)/i);
  out.evaluation = boxUnder(/Supervisor(?:['’]s)?\s*Evaluation\s*:/i);

  // Signature lines: "Signature of Student: ______  Date: ______"
  const sigSpot = (l: Line, m: RegExpExecArray) => {
    const x = xAt(l, m.index + m[0].length) + 2;
    const d = /Date\s*:/i.exec(l.text.slice(m.index + m[0].length));
    const dateIdx = d ? m.index + m[0].length + d.index : -1;
    const sigRight = dateIdx >= 0 ? xAt(l, dateIdx) - 8 : sizes[l.page].w - 60;
    const spot: Spot & { date?: Spot } = { page: l.page, x, y: l.y - 2, width: sigRight - x };
    if (d) {
      const dx = xAt(l, dateIdx + d[0].length) + 3;
      spot.date = { page: l.page, x: dx, y: l.y + 1, width: Math.max(50, sizes[l.page].w - 40 - dx) };
    }
    return spot;
  };
  const supRe = /Signature of (?:the\s+)?(?:Internship\s+|Site\s+)?Supervisor\s*:?/i;
  const stuRe = /Signature of (?:the\s+)?Student\s*:?/i;
  for (const l of lines) {
    const ms = supRe.exec(l.text);
    if (ms) {
      if (out.evaluation && l.page === out.evaluation.page && l.y <= out.evaluation.y + 20) {
        if (!out.evaluationSig) out.evaluationSig = sigSpot(l, ms);
      } else if (!out.supervisorSig) out.supervisorSig = sigSpot(l, ms);
    }
    const mt = stuRe.exec(l.text);
    if (mt && !out.studentSig) out.studentSig = sigSpot(l, mt);
  }
  out.found += [out.duties, out.supervisorSig, out.studentSig].filter(Boolean).length;
  return out;
}
