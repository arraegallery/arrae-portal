/** Intern constants that both server and browser code use. */

export const COURSES = [
  { id: "ARH4941", label: "ARH4941 (undergraduate)" },
  { id: "ART4941", label: "ART4941 (undergraduate)" },
  { id: "PGY4940", label: "PGY4940 (undergraduate)" },
  { id: "ARH5940", label: "ARH5940 (graduate)" },
  { id: "ART5940", label: "ART5940 (graduate)" },
  { id: "GRA4940", label: "GRA4940 Graphic Design (undergraduate)" },
] as const;

/** FIU's table: credits and the hours they require. 0 credits = variable hours. */
export const CREDIT_OPTIONS = [
  { credits: 0, hours: null, label: "0 credits (variable hours)" },
  { credits: 3, hours: 144, label: "3 credits (144 hours)" },
  { credits: 6, hours: 288, label: "6 credits (288 hours)" },
] as const;

export const CARD_STATUSES = [
  { id: "todo", label: "To do" },
  { id: "doing", label: "In progress" },
  { id: "review", label: "Submitted for review" },
  { id: "done", label: "Done" },
] as const;
export type CardStatus = (typeof CARD_STATUSES)[number]["id"];

/**
 * Semester dates to start from. Spring 2027 is FIU's official term (Jan 11 – May 1, 2027);
 * the others are estimates and can be changed on the form.
 */
export function semesterPresets(today: string) {
  const y = Number(today.slice(0, 4));
  const list = [];
  for (const yr of [y, y + 1]) {
    list.push(
      yr === 2027 ? { label: "Spring 2027", from: "2027-01-11", to: "2027-05-01" } : { label: `Spring ${yr}`, from: `${yr}-01-11`, to: `${yr}-05-01` },
      { label: `Summer ${yr}`, from: `${yr}-05-10`, to: `${yr}-08-06` },
      { label: `Fall ${yr}`, from: `${yr}-08-24`, to: `${yr}-12-12` },
    );
  }
  // Semesters that haven't started yet, or started in the last few weeks (late starters).
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  return list.filter((p) => p.from >= cutoff).slice(0, 4);
}

export const wordCount = (t: string | null | undefined) => (t ?? "").trim().split(/\s+/).filter(Boolean).length;
