"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { CARD_STATUSES, type CardStatus } from "@/lib/intern-kinds";
import type { BoardCard, R } from "@/lib/intern-types";
import { addCardFile, addComment, deleteCard, deleteCardFile, moveCard, prepareCardUpload, saveCard, setWorkSample, toggleChecklistItem } from "./actions";

type Role = "owner" | "manager" | "intern";

const dueLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const daysTo = (d: string, today: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<R<unknown>>, after?: () => void) =>
    start(async () => {
      setError(null);
      try {
        const r = await fn();
        if (!r.ok) return setError(r.error);
        after?.();
        router.refresh();
      } catch (e) {
        setError((e as Error).message || "Something went wrong. Please reload the page and try again.");
      }
    });
  return { pending, error, setError, run };
}

export function DueBadge({ due, today, done }: { due: string | null; today: string; done?: boolean }) {
  if (!due) return null;
  const d = daysTo(due, today);
  const tone = done ? "bg-paper text-muted" : d < 0 ? "bg-rose-100 text-rose-800" : d <= 2 ? "bg-amber-100 text-amber-900" : "bg-paper text-muted";
  const text = done ? `Due ${dueLabel(due)}` : d < 0 ? `Overdue · ${dueLabel(due)}` : d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due ${dueLabel(due)}`;
  return <span className={`rounded px-1.5 py-0.5 text-[11px] ${tone}`}>{text}</span>;
}

export function Board({ internshipId, role, me, cards, today, internFirst }: { internshipId: string; role: Role; me: string; cards: BoardCard[]; today: string; internFirst: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<CardStatus | null>(null);
  const { pending, error, run } = useAct();
  const open = cards.find((c) => c.id === openId) ?? null;

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("card");
    if (id) setOpenId(id);
  }, []);

  const canDrop = (from: CardStatus, to: CardStatus) => from !== to && (role !== "intern" || (to !== "done" && from !== "done"));
  const drop = (to: CardStatus) => {
    const c = cards.find((x) => x.id === drag);
    setDrag(null);
    setOver(null);
    if (!c || !canDrop(c.status, to)) return;
    run(() => moveCard(c.id, to));
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button onClick={() => setAdding(true)} className="rounded-md bg-ink px-3 py-1.5 text-sm text-white">
          + Add a card
        </button>
        <span className="text-xs text-muted">
          {role === "intern"
            ? "Drag a card to the next column as you work, or open it for buttons. ARRAE marks it Done after reviewing it."
            : `Drag cards between columns, or open one to review ${internFirst}'s work.`}
        </span>
        {pending && <span className="text-xs text-muted">Saving…</span>}
        {error && <span className="text-xs text-rose-700">{error}</span>}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {CARD_STATUSES.map((col) => {
          const list = cards.filter((c) => c.status === col.id);
          const dragging = cards.find((c) => c.id === drag);
          const allowed = dragging ? canDrop(dragging.status, col.id) : false;
          return (
            <section
              key={col.id}
              onDragOver={(e) => {
                if (allowed) {
                  e.preventDefault();
                  setOver(col.id);
                }
              }}
              onDragLeave={() => setOver((o) => (o === col.id ? null : o))}
              onDrop={() => drop(col.id)}
              className={`min-h-40 rounded-lg p-2 ring-1 transition ${over === col.id ? "bg-white ring-ink" : "bg-paper ring-line"}`}
              aria-label={col.label}
            >
              <h3 className="mb-2 flex items-center justify-between px-1 text-xs font-semibold uppercase tracking-wider text-muted">
                {col.label}
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-normal ring-1 ring-line">{list.length}</span>
              </h3>
              <div className="space-y-2">
                {list.map((c) => {
                  const steps = c.checklist.length;
                  const doneSteps = c.checklist.filter((x) => x.done).length;
                  return (
                    <button
                      key={c.id}
                      draggable
                      onDragStart={() => setDrag(c.id)}
                      onDragEnd={() => setDrag(null)}
                      onClick={() => setOpenId(c.id)}
                      className="block w-full cursor-grab rounded-md bg-white p-3 text-left text-sm shadow-sm ring-1 ring-line hover:ring-ink"
                    >
                      <span className="block font-medium">{c.title}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                        <DueBadge due={c.dueDate} today={today} done={c.status === "done"} />
                        {steps > 0 && <span>☑ {doneSteps}/{steps}</span>}
                        {c.files.length > 0 && <span>📎 {c.files.length}</span>}
                        {c.files.some((f) => f.workSample) && <span title="Has a work sample for the packet">★</span>}
                        {c.comments.length > 0 && <span>💬 {c.comments.length}</span>}
                      </span>
                    </button>
                  );
                })}
                {!list.length && <p className="px-1 py-4 text-center text-xs text-muted">{col.id === "todo" ? "Nothing to do yet" : "—"}</p>}
              </div>
            </section>
          );
        })}
      </div>
      {adding && <CardEditor internshipId={internshipId} card={null} onClose={() => setAdding(false)} />}
      {open && <CardPanel key={open.id} internshipId={internshipId} card={open} role={role} me={me} today={today} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function Modal({ children, onClose, wide }: { children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:p-10" onClick={onClose}>
      <div className={`w-full ${wide ? "max-w-3xl" : "max-w-lg"} rounded-xl bg-white p-5 shadow-xl`} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

const field = "mt-1 w-full rounded-md bg-white px-2 py-1.5 text-sm ring-1 ring-line";

function CardEditor({ internshipId, card, onClose }: { internshipId: string; card: BoardCard | null; onClose: () => void }) {
  const [title, setTitle] = useState(card?.title ?? "");
  const [description, setDescription] = useState(card?.description ?? "");
  const [due, setDue] = useState(card?.dueDate ?? "");
  const [steps, setSteps] = useState(card?.checklist ?? []);
  const [step, setStep] = useState("");
  const { pending, error, run } = useAct();
  const save = () => run(() => saveCard(internshipId, card?.id ?? null, { title, description, dueDate: due || null, checklist: step.trim() ? [...steps, { text: step, done: false }] : steps }), onClose);
  return (
    <Modal onClose={onClose}>
      <h2 className="font-display text-2xl">{card ? "Edit card" : "Add a card"}</h2>
      <label className="mt-3 block text-sm">
        Title
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Write 3 Instagram captions for Volume IV" className={field} />
      </label>
      <label className="mt-3 block text-sm">
        Details (optional)
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder="What needs doing, and what “done” looks like" className={field} />
      </label>
      <label className="mt-3 block text-sm">
        Due date (optional)
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={`${field} max-w-48`} />
      </label>
      <div className="mt-3 text-sm">
        Steps (optional)
        <ul className="mt-1 space-y-1">
          {steps.map((x, n) => (
            <li key={n} className="flex items-center gap-2">
              <span className="flex-1 rounded-md bg-paper px-2 py-1">{x.text}</span>
              <button onClick={() => setSteps(steps.filter((_, k) => k !== n))} className="text-xs text-muted underline">
                Remove
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-1 flex gap-2">
          <input
            value={step}
            onChange={(e) => setStep(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && step.trim()) {
                e.preventDefault();
                setSteps([...steps, { text: step.trim(), done: false }]);
                setStep("");
              }
            }}
            placeholder="Type a step and press Enter"
            className={field}
          />
        </div>
      </div>
      {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={onClose} className="rounded-md px-3 py-2 text-sm ring-1 ring-line">
          Cancel
        </button>
        <button disabled={pending || !title.trim()} onClick={save} className="rounded-md bg-ink px-4 py-2 text-sm text-white disabled:opacity-40">
          {pending ? "Saving…" : card ? "Save" : "Add card"}
        </button>
      </div>
    </Modal>
  );
}

function CardPanel({ internshipId, card, role, me, today, onClose }: { internshipId: string; card: BoardCard; role: Role; me: string; today: string; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [link, setLink] = useState("");
  const [upload, setUpload] = useState<string | null>(null);
  const { pending, error, setError, run } = useAct();
  const staff = role !== "intern";
  if (editing) return <CardEditor internshipId={internshipId} card={card} onClose={() => setEditing(false)} />;

  const sendFile = async (file: File) => {
    setError(null);
    setUpload(`Uploading ${file.name}…`);
    try {
      const slot = await prepareCardUpload(card.id, file.name, file.size);
      if (!slot.ok) throw new Error(slot.error);
      const { createClient } = await import("@supabase/supabase-js");
      const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
      const r = await supabase.storage.from("artworks").uploadToSignedUrl(slot.value.path, slot.value.token, file, { contentType: file.type || "application/octet-stream" });
      if (r.error) throw new Error(`The file didn't upload: ${r.error.message}`);
      run(() => addCardFile(card.id, { path: slot.value.path, fileName: file.name, contentType: file.type || null, sizeBytes: file.size }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUpload(null);
    }
  };

  const move = (to: CardStatus, label: string, tone: "dark" | "light" = "dark") => (
    <button
      disabled={pending}
      onClick={() => run(() => moveCard(card.id, to, note), () => setNote(""))}
      className={`rounded-md px-3 py-2 text-sm disabled:opacity-40 ${tone === "dark" ? "bg-ink text-white" : "ring-1 ring-line"}`}
    >
      {label}
    </button>
  );

  return (
    <Modal onClose={onClose} wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-muted">{CARD_STATUSES.find((x) => x.id === card.status)?.label}</p>
          <h2 className="font-display text-2xl">{card.title}</h2>
          <div className="mt-1 flex gap-2">
            <DueBadge due={card.dueDate} today={today} done={card.status === "done"} />
          </div>
        </div>
        <div className="flex gap-2 text-sm">
          {(staff || card.createdBy === me) && (
            <button onClick={() => setEditing(true)} className="rounded-md px-3 py-1.5 ring-1 ring-line">
              Edit
            </button>
          )}
          <button onClick={onClose} className="rounded-md px-3 py-1.5 ring-1 ring-line" aria-label="Close">
            Close
          </button>
        </div>
      </div>

      {card.description && <p className="mt-3 whitespace-pre-wrap text-sm">{card.description}</p>}

      {card.checklist.length > 0 && (
        <ul className="mt-4 space-y-1 text-sm">
          {card.checklist.map((x, n) => (
            <li key={n}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={x.done} disabled={pending} onChange={(e) => run(() => toggleChecklistItem(card.id, n, e.target.checked))} />
                <span className={x.done ? "text-muted line-through" : ""}>{x.text}</span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <section className="mt-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Work and files</h3>
        <ul className="mt-2 space-y-1.5 text-sm">
          {card.files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-md bg-paper px-2 py-1.5">
              <a href={f.href} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate underline">
                {f.isLink ? "🔗" : f.isImage ? "🖼" : "📄"} {f.name}
              </a>
              <span className="text-[11px] text-muted">
                {f.by} · {when(f.at)}
              </span>
              <button
                onClick={() => run(() => setWorkSample(f.id, !f.workSample))}
                className={`rounded px-2 py-0.5 text-xs ring-1 ${f.workSample ? "bg-amber-100 ring-amber-300" : "ring-line"}`}
                title="Work samples go into the end-of-semester packet (FIU's “examples of work”)"
              >
                {f.workSample ? "★ Work sample" : "☆ Use as work sample"}
              </button>
              {(staff || f.mine === me) && (
                <button onClick={() => confirm(`Delete ${f.name}?`) && run(() => deleteCardFile(f.id))} className="text-xs text-muted underline">
                  Delete
                </button>
              )}
            </li>
          ))}
          {!card.files.length && <li className="text-xs text-muted">Nothing uploaded yet.</li>}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <label className="cursor-pointer rounded-md bg-white px-3 py-1.5 ring-1 ring-line hover:ring-ink">
            Upload a file
            <input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && sendFile(e.target.files[0])} />
          </label>
          <span className="text-xs text-muted">or</span>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a link (Google Doc, Canva, Instagram post…)" className="min-w-0 flex-1 rounded-md bg-white px-2 py-1.5 ring-1 ring-line" />
          <button disabled={!link.trim() || pending} onClick={() => run(() => addCardFile(card.id, { url: link, fileName: link }), () => setLink(""))} className="rounded-md px-3 py-1.5 ring-1 ring-line disabled:opacity-40">
            Add link
          </button>
        </div>
        {upload && <p className="mt-1 text-xs text-muted">{upload}</p>}
      </section>

      <section className="mt-5 rounded-lg bg-paper p-3">
        <label className="block text-xs text-muted">
          {role === "intern" ? "A note with your submission (optional)" : card.status === "review" ? `A note to go with your decision (optional)` : "A note (optional)"}
          <input value={note} onChange={(e) => setNote(e.target.value)} className={field} placeholder={card.status === "review" && staff ? "e.g. Great, just fix the artist's name in the second caption" : ""} />
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          {role === "intern" && card.status === "todo" && move("doing", "Start working on it")}
          {role === "intern" && (card.status === "todo" || card.status === "doing") && move("review", "Submit for review")}
          {role === "intern" && card.status === "review" && move("doing", "Take it back to keep working", "light")}
          {role === "intern" && card.status === "doing" && move("todo", "Move back to To do", "light")}
          {staff && card.status === "review" && move("done", "Approve: mark Done")}
          {staff && card.status === "review" && move("doing", "Send back for changes", "light")}
          {staff && card.status !== "review" && card.status !== "done" && move("done", "Mark Done", "light")}
          {staff && card.status === "done" && move("doing", "Reopen", "light")}
          {role === "intern" && card.status === "done" && <p className="text-sm text-emerald-800">Approved and done. 🎉</p>}
        </div>
      </section>

      <section className="mt-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Comments</h3>
        <div className="mt-2 flex gap-2">
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="Write a comment. They'll get an email." className={field} />
          <button disabled={!comment.trim() || pending} onClick={() => run(() => addComment(card.id, comment), () => setComment(""))} className="self-end rounded-md bg-ink px-3 py-2 text-sm text-white disabled:opacity-40">
            Post
          </button>
        </div>
        <ul className="mt-3 space-y-2 text-sm">
          {card.comments.map((m) => (
            <li key={m.id} className="rounded-md bg-paper p-2">
              <p className="text-[11px] text-muted">
                {m.author === me ? "You" : m.by} · {when(m.at)}
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ul>
      </section>

      {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
      {(staff || card.createdBy === me) && (
        <div className="mt-6 border-t border-line pt-3 text-right">
          <button onClick={() => confirm("Delete this card and its files?") && run(() => deleteCard(card.id), onClose)} className="text-xs text-rose-700 underline">
            Delete card
          </button>
        </div>
      )}
    </Modal>
  );
}
