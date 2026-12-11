import { asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { adminEmails } from "./auth";
import type { BoardCard } from "./intern-types";

/** Everything the kanban board shows for one internship. */
export async function boardCards(internshipId: string): Promise<BoardCard[]> {
  const cards = await db.select().from(s.internCards).where(eq(s.internCards.internshipId, internshipId)).orderBy(asc(s.internCards.sort), asc(s.internCards.createdAt));
  if (!cards.length) return [];
  const ids = cards.map((c) => c.id);
  const [files, comments, team] = await Promise.all([
    db.select().from(s.internFiles).where(inArray(s.internFiles.cardId, ids)).orderBy(asc(s.internFiles.createdAt)),
    db.select().from(s.internComments).where(inArray(s.internComments.cardId, ids)).orderBy(desc(s.internComments.createdAt)),
    db.select({ email: s.teamMembers.email, name: s.teamMembers.name }).from(s.teamMembers),
  ]);
  const names = new Map(team.map((t) => [t.email, t.name?.split(/\s+/)[0] || t.email]));
  const nameOf = (e: string) => names.get(e) ?? (adminEmails().includes(e) ? "ARRAE" : e.split("@")[0]);
  return cards.map((c) => ({
    id: c.id,
    title: c.title,
    description: c.description,
    status: c.status as BoardCard["status"],
    dueDate: c.dueDate,
    checklist: c.checklist,
    createdBy: c.createdBy,
    submittedAt: c.submittedAt?.toISOString() ?? null,
    doneAt: c.doneAt?.toISOString() ?? null,
    files: files
      .filter((f) => f.cardId === c.id)
      .map((f) => ({
        id: f.id,
        name: f.fileName,
        href: f.url ?? `/api/interns/files/${f.id}`,
        isLink: !!f.url,
        isImage: /^image\//.test(f.contentType ?? ""),
        workSample: f.workSample,
        by: nameOf(f.uploadedBy),
        mine: f.uploadedBy,
        at: f.createdAt.toISOString(),
      })),
    comments: comments
      .filter((m) => m.cardId === c.id)
      .map((m) => ({ id: m.id, by: nameOf(m.author), author: m.author, body: m.body, at: m.createdAt.toISOString() })),
  }));
}
