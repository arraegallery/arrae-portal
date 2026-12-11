import type { CardStatus } from "./intern-kinds";

/** Shapes the intern pages pass from the server to the browser. */

export type BoardFile = { id: string; name: string; href: string; isLink: boolean; isImage: boolean; workSample: boolean; by: string; mine: string; at: string };
export type BoardComment = { id: string; by: string; author: string; body: string; at: string };
export type BoardCard = {
  id: string;
  title: string;
  description: string | null;
  status: CardStatus;
  dueDate: string | null;
  checklist: { text: string; done: boolean }[];
  createdBy: string;
  submittedAt: string | null;
  doneAt: string | null;
  files: BoardFile[];
  comments: BoardComment[];
};

export type Progress = {
  logged: number;
  required: number;
  left: number;
  weeklyTarget: number;
  neededPerWeek: number;
  expected: number;
  behindBy: number;
  state: "done" | "not-started" | "on-track" | "behind";
  weeksLeft: number;
};

/** Result of a server action wrapped in asResult. */
export type R<T = unknown> = { ok: true; value: T } | { ok: false; error: string };
