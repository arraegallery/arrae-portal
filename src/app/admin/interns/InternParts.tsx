"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { uploadToSlot } from "@/lib/upload-slot";
import { SignaturePad } from "@/components/SignaturePad";
import { COURSES, CREDIT_OPTIONS, semesterPresets, wordCount } from "@/lib/intern-kinds";
import type { Progress, R } from "@/lib/intern-types";
import {
  addIntern,
  clearSupervisorSignature,
  copyFromInternship,
  deleteInternship,
  prepareOwnContractUpload,
  prepareSignedContractUpload,
  prepareTemplateUpload,
  resendWelcome,
  saveEvaluation,
  saveFinalReport,
  saveJournal,
  saveMyDetails,
  saveOwnContract,
  savePlan,
  saveSignedContract,
  saveSupervisorSettings,
  saveTemplate,
  setInternshipEnded,
  signContractAsIntern,
  signContractAsSupervisor,
  signEvaluation,
  updateInternship,
  type InternInput,
  type PlanItem,
} from "./actions";

export const field = "mt-1 w-full rounded-md bg-white px-2 py-1.5 text-sm ring-1 ring-line";
const btn = "rounded-md bg-ink px-4 py-2 text-sm text-white disabled:opacity-40";
const btnLight = "rounded-md bg-white px-3 py-2 text-sm ring-1 ring-line disabled:opacity-40";

function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const run = <T,>(fn: () => Promise<R<T>>, ok?: string | ((v: T) => string | void)) =>
    start(async () => {
      setError(null);
      setDone(null);
      try {
        const r = await fn();
        if (!r.ok) return setError(r.error);
        const m = typeof ok === "function" ? ok(r.value) : ok;
        if (m) setDone(m);
        router.refresh();
      } catch (e) {
        setError((e as Error).message || "Something went wrong. Please reload the page and try again.");
      }
    });
  return { pending, error, done, setError, run };
}

function Msg({ error, done }: { error: string | null; done: string | null }) {
  if (error) return <p className="mt-2 text-sm text-rose-700">{error}</p>;
  if (done) return <p className="mt-2 text-sm text-emerald-800">{done}</p>;
  return null;
}

async function uploadTo(slot: { path: string; token: string }, file: File) {
  const r = await uploadToSlot(slot.path, slot.token, file, file.type || "application/pdf");
  if (r.error) throw new Error(`The file didn't upload: ${r.error.message}`);
}

/* ---------- Progress bar ---------- */

const h1 = (n: number) => (Math.round(n * 10) / 10).toString();

export function HoursBar({ p, endLabel, compact }: { p: Progress; endLabel: string; compact?: boolean }) {
  const pct = Math.min(100, (p.logged / Math.max(1, p.required)) * 100);
  const expPct = Math.min(100, (p.expected / Math.max(1, p.required)) * 100);
  const tone = p.state === "behind" ? "bg-rose-500" : p.state === "done" ? "bg-emerald-600" : "bg-ink";
  const line =
    p.state === "done"
      ? "All required hours are in. 🎉"
      : p.state === "not-started"
        ? `Starts soon. The target is about ${h1(p.weeklyTarget)} hours a week.`
        : p.state === "behind"
          ? `Behind: ${h1(p.neededPerWeek)} hours a week are needed to finish by ${endLabel}.`
          : `On track: about ${h1(Math.max(p.neededPerWeek, 0))} hours a week keeps the pace to ${endLabel}.`;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={compact ? "text-sm font-semibold" : "font-display text-2xl"}>
          {h1(p.logged)} <span className="text-muted">of {h1(p.required)} hours</span>
        </span>
        {!compact && <span className="text-xs text-muted">{h1(p.left)} to go</span>}
      </div>
      <div className="relative mt-1.5 h-2.5 overflow-hidden rounded-full bg-paper ring-1 ring-line">
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
        {p.state !== "done" && p.state !== "not-started" && <div className="absolute top-0 h-full w-0.5 bg-amber-500" style={{ left: `${expPct}%` }} title="Where the hours should be by today" />}
      </div>
      <p className={`mt-1 text-xs ${p.state === "behind" ? "text-rose-700" : "text-muted"}`}>{line}</p>
    </div>
  );
}

/* ---------- Add or edit an intern (owner) ---------- */

export function InternForm({
  today,
  managers,
  initial,
  id,
  earlier = [],
}: {
  today: string;
  managers: { email: string; name: string }[];
  initial?: InternInput;
  id?: string;
  earlier?: { id: string; label: string }[];
}) {
  const router = useRouter();
  const presets = semesterPresets(today);
  const first = presets[0];
  const [v, setV] = useState<InternInput>(
    initial ?? { name: "", email: "", fiu: true, semester: first.label, startDate: first.from, endDate: first.to, requiredHours: 144, managerEmail: null },
  );
  const [welcome, setWelcome] = useState(true);
  const [copyFrom, setCopyFrom] = useState("");
  const { pending, error, done, run } = useAct();
  const set = (p: Partial<InternInput>) => setV({ ...v, ...p });
  const pickSemester = (label: string) => {
    const p = presets.find((x) => x.label === label);
    set(p ? { semester: p.label, startDate: p.from, endDate: p.to } : { semester: label });
  };
  const submit = () =>
    id
      ? run(() => updateInternship(id, v), "Saved.")
      : run(
          async () => {
            const r = await addIntern({ ...v, welcome });
            if (r.ok && copyFrom) await copyFromInternship(r.value.id, copyFrom);
            return r;
          },
          (r) => {
            router.push(`/admin/interns/${r.id}?added=${r.emailed ? "emailed" : welcome ? "not-emailed" : "1"}`);
          },
        );
  return (
    <div className="space-y-5">
      {!id && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            1. Intern&apos;s full name
            <input value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="As it should print on FIU's contract" className={field} />
          </label>
          <label className="block text-sm">
            2. Their email (they sign in with this)
            <input type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} placeholder="name@gmail.com or name@fiu.edu" className={field} />
          </label>
        </div>
      )}
      {id && (
        <label className="block text-sm">
          Intern&apos;s full name
          <input value={v.name} onChange={(e) => set({ name: e.target.value })} className={field} />
        </label>
      )}

      <label className="flex items-start gap-2 rounded-lg bg-paper p-3 text-sm">
        <input type="checkbox" checked={v.fiu} onChange={(e) => set({ fiu: e.target.checked })} className="mt-1" />
        <span>
          <b>FIU intern</b>
          <span className="block text-xs text-muted">Adds FIU&apos;s contract (Panther ID, course, credits, signatures) and the FIU end-of-semester packet. Untick for an intern from anywhere else.</span>
        </span>
      </label>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">
          {id ? "Semester" : "3. Semester"}
          <select value={presets.some((p) => p.label === v.semester) ? v.semester : "other"} onChange={(e) => pickSemester(e.target.value === "other" ? v.semester : e.target.value)} className={field}>
            {presets.map((p) => (
              <option key={p.label}>{p.label}</option>
            ))}
            {!presets.some((p) => p.label === v.semester) && <option value="other">{v.semester}</option>}
          </select>
        </label>
        <label className="block text-sm">
          Start date
          <input type="date" value={v.startDate} onChange={(e) => set({ startDate: e.target.value })} className={field} />
        </label>
        <label className="block text-sm">
          End date
          <input type="date" value={v.endDate} onChange={(e) => set({ endDate: e.target.value })} className={field} />
        </label>
      </div>

      <div className="text-sm">
        {id ? "Minimum required hours" : "4. Minimum required hours"}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {[144, 288].map((n) => (
            <button key={n} type="button" onClick={() => set({ requiredHours: n })} className={`rounded-md px-3 py-1.5 ring-1 ${v.requiredHours === n ? "bg-ink text-white ring-ink" : "bg-white ring-line"}`}>
              {n} hours {n === 144 ? "(3 credits)" : "(6 credits)"}
            </button>
          ))}
          <span className="text-xs text-muted">or type:</span>
          <input type="number" min={1} value={v.requiredHours || ""} onChange={(e) => set({ requiredHours: Number(e.target.value) })} className="w-24 rounded-md bg-white px-2 py-1.5 ring-1 ring-line" />
        </div>
      </div>

      <label className="block text-sm">
        {id ? "Manager (optional)" : "5. Manager (optional)"}
        <select value={v.managerEmail ?? ""} onChange={(e) => set({ managerEmail: e.target.value || null })} className={`${field} max-w-md`}>
          <option value="">No manager: only you oversee their work</option>
          {managers.map((m) => (
            <option key={m.email} value={m.email}>
              {m.name}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-muted">A team member who can add cards, review work and gets the reminder emails. They never see the intern&apos;s Panther ID, contract or your evaluation.</span>
      </label>

      {!id && earlier.length > 0 && (
        <label className="block text-sm">
          6. Copy the duties, learning outcomes and cards from an earlier intern (optional)
          <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} className={`${field} max-w-md`}>
            <option value="">Start with an empty board</option>
            {earlier.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {!id && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={welcome} onChange={(e) => setWelcome(e.target.checked)} className="mt-1" />
          <span>
            Send the welcome email now
            <span className="block text-xs text-muted">It walks them through signing in, filling in their details, uploading their department&apos;s contract, the board, logging hours and the journal.</span>
          </span>
        </label>
      )}

      <div>
        <button disabled={pending} onClick={submit} className={btn}>
          {pending ? "Saving…" : id ? "Save changes" : welcome ? "Save and send welcome email" : "Save"}
        </button>
        <Msg error={error} done={done} />
      </div>
    </div>
  );
}

export function InternAdminActions({ id, ended, welcomeSent }: { id: string; ended: boolean; welcomeSent: string | null }) {
  const router = useRouter();
  const { pending, error, done, run } = useAct();
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button disabled={pending} onClick={() => run(() => resendWelcome(id), (ok) => (ok ? "Welcome email sent." : "The email didn't go out. Check the Resend settings."))} className={btnLight}>
        {welcomeSent ? "Send the welcome email again" : "Send the welcome email"}
      </button>
      <button disabled={pending} onClick={() => run(() => setInternshipEnded(id, !ended), ended ? "Running again." : "Marked finished.")} className={btnLight}>
        {ended ? "Mark as running again" : "Mark internship finished"}
      </button>
      <button
        disabled={pending}
        onClick={() => {
          if (!confirm("Delete this internship with its board, uploads, journal and report? Their logged hours stay on the schedule.")) return;
          run(async () => {
            const r = await deleteInternship(id);
            if (r.ok) router.push("/admin/interns");
            return r;
          });
        }}
        className="rounded-md px-3 py-2 text-sm text-rose-700 ring-1 ring-rose-200"
      >
        Delete
      </button>
      <Msg error={error} done={done} />
    </div>
  );
}

/* ---------- Settings (owner) ---------- */

type Sup = { name: string; title: string; institution: string; address: string; phone: string; email: string };

export function SupervisorSettings({ initial, customTemplate }: { initial: Sup; customTemplate: boolean }) {
  const [v, setV] = useState(initial);
  const { pending, error, done, run, setError } = useAct();
  const [file, setFile] = useState<File | null>(null);
  const rows: [keyof Sup, string, string][] = [
    ["name", "Supervisor name", "Anai Fonte"],
    ["title", "Supervisor job title", "Owner"],
    ["institution", "Institution", "ARRAE Gallery"],
    ["address", "Institution address", "3680 Grand Avenue, Miami, FL 33133"],
    ["phone", "Phone", "(305) 000-0000"],
    ["email", "Email", "hello@arraegallery.com"],
  ];
  const uploadTemplate = () =>
    file &&
    run(async () => {
      const slot = await prepareTemplateUpload(file.name, file.size);
      if (!slot.ok) return slot;
      await uploadTo(slot.value, file);
      return saveTemplate(slot.value.path);
    }, "New FIU form saved. Every contract and packet uses it from now on.");
  return (
    <div>
      <p className="text-sm text-muted">These print on every FIU contract, in the supervisor and institution boxes.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {rows.map(([k, label, ph]) => (
          <label key={k} className="block text-sm">
            {label}
            <input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder={ph} className={field} />
          </label>
        ))}
      </div>
      <button disabled={pending} onClick={() => run(() => saveSupervisorSettings(v), "Saved.")} className={`${btn} mt-3`}>
        Save
      </button>
      <div className="mt-6 border-t border-line pt-4">
        <p className="text-sm">
          <b>FIU&apos;s form.</b> The portal fills in FIU&apos;s fillable contract (version &ldquo;Updated 07/2026&rdquo;).{" "}
          {customTemplate ? "You uploaded a newer version, which is the one in use." : "If FIU sends a newer version, upload the PDF here."}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <button disabled={!file || pending} onClick={uploadTemplate} className={btnLight}>
            Upload new FIU form
          </button>
          {customTemplate && (
            <button disabled={pending} onClick={() => run(() => saveTemplate(null), "Back to the built-in 07/2026 form.")} className="text-xs text-muted underline">
              Go back to the built-in form
            </button>
          )}
        </div>
      </div>
      <Msg error={error} done={done} />
      {error && <button onClick={() => setError(null)} className="text-xs underline">Dismiss</button>}
    </div>
  );
}

/* ---------- FIU contract: owner side ---------- */

export function ContractOwnerPanel({
  id,
  details,
  form,
  hasDuties,
  studentSigned,
  supervisorSigned,
  fiuSigned,
  savedSignature,
}: {
  id: string;
  details: string | null;
  form: { name: string; note: string | null; at: string } | null;
  hasDuties: boolean;
  studentSigned: string | null;
  supervisorSigned: string | null;
  fiuSigned: string | null;
  savedSignature: string | null;
}) {
  const [sig, setSig] = useState<string | null>(savedSignature);
  const [file, setFile] = useState<File | null>(null);
  const { pending, error, done, run } = useAct();
  const upload = () =>
    file &&
    run(async () => {
      const slot = await prepareSignedContractUpload(id, file.name, file.size);
      if (!slot.ok) return slot;
      await uploadTo(slot.value, file);
      return saveSignedContract(id, slot.value.path);
    }, "Saved. The fully signed copy is on file and goes into the packet.");
  return (
    <div className="space-y-4">
      <ol className="space-y-2 text-sm">
        <Step
          done={!!details}
          n={1}
          text={
            details
              ? `Intern filled in their details (${details})${form ? ` and uploaded their department's contract (${form.at})` : ". No contract uploaded, so the portal uses FIU Art + Art History's standard form"}`
              : "Waiting for the intern to fill in their details and upload their department's contract"
          }
        />
        <Step done={hasDuties} n={2} text={hasDuties ? "Duties and learning outcomes are in (box below)" : "Add their duties and learning outcomes (box below)"} />
        <Step done={!!supervisorSigned} n={3} text={supervisorSigned ? `You signed (${supervisorSigned}). The intern got an email to sign.` : "Sign as the supervisor. The intern is emailed to sign next"} />
        <Step done={!!studentSigned} n={4} text={studentSigned ? `The intern signed (${studentSigned}) and sends it to their department` : "The intern signs, downloads it and sends it to their department"} />
        <Step done={!!fiuSigned} n={5} text={fiuSigned ? `The department's fully signed copy is uploaded (${fiuSigned})` : "Optional: upload the copy the department sends back with their signatures"} />
      </ol>

      <div className="rounded-lg bg-paper p-3 text-sm">
        <p className="font-medium">The form</p>
        <OwnContractUpload id={id} current={form} locked={!!supervisorSigned} who="owner" />
      </div>

      {!supervisorSigned && (
        <div className="rounded-lg bg-paper p-3">
          <p className="text-sm font-medium">Sign as the supervisor</p>
          {!details || !hasDuties ? (
            <p className="text-xs text-muted">You can sign once the intern has filled in their details and you&apos;ve added the duties and learning outcomes.</p>
          ) : (
            <>
              <p className="text-xs text-muted">
                Click &ldquo;Preview the contract&rdquo; below to check it first. {savedSignature ? "Your saved signature from the Agreements page is filled in; clear it to draw a new one." : "Draw your signature below."}
              </p>
              <div className="mt-2 max-w-md">
                <SignaturePad initial={savedSignature} onChange={setSig} height={130} />
              </div>
              <button disabled={!sig || pending} onClick={() => run(() => signContractAsSupervisor(id, sig!), "Signed. The intern got an email to sign it and send it to their department.")} className={`${btn} mt-2`}>
                Sign and send to the intern
              </button>
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <a href={`/api/interns/${id}/contract`} target="_blank" rel="noreferrer" className={studentSigned ? btn : btnLight}>
          {studentSigned ? "Download the contract (PDF)" : "Preview the contract (PDF)"}
        </a>
        {fiuSigned && (
          <a href={`/api/interns/${id}/signed-contract`} className={btnLight}>
            Open the department&apos;s signed copy
          </a>
        )}
        {supervisorSigned && (
          <button disabled={pending} onClick={() => confirm("Take your signature off the contract? You can then change the form or the duties and sign again.") && run(() => clearSupervisorSignature(id), "Your signature was removed.")} className="text-xs text-muted underline">
            Remove my signature
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs text-muted">Upload the department&apos;s signed copy:</span>
        <input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <button disabled={!file || pending} onClick={upload} className={btnLight}>
          Upload
        </button>
      </div>
      <Msg error={error} done={done} />
    </div>
  );
}

/** The blank contract from the intern's department. Without one, the standard FIU Art + Art History form is used. */
export function OwnContractUpload({
  id,
  current,
  locked,
  who,
}: {
  id: string;
  current: { name: string; note: string | null; at: string } | null;
  locked: boolean;
  who: "intern" | "owner";
}) {
  const [file, setFile] = useState<File | null>(null);
  const { pending, error, done, run } = useAct();
  const upload = () =>
    file &&
    run(
      async () => {
        const slot = await prepareOwnContractUpload(id, file.name, file.size);
        if (!slot.ok) return slot;
        await uploadTo(slot.value, file);
        return saveOwnContract(id, slot.value.path, file.name);
      },
      (r) => `Uploaded. ${r.note ?? ""}${who === "intern" ? " ARRAE has been told." : ""}`,
    );
  return (
    <div className="mt-1 space-y-2 text-sm">
      {current ? (
        <p>
          Using <b>{current.name}</b> (uploaded {current.at}).{" "}
          <a href={`/api/interns/${id}/form`} target="_blank" rel="noreferrer" className="underline">
            Open the blank form
          </a>
          {current.note && <span className="block text-xs text-muted">{current.note}</span>}
        </p>
      ) : (
        <p className="text-muted">Using FIU Art + Art History&apos;s standard contract (ART/ARH/PGY courses).</p>
      )}
      {!locked && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <button disabled={!file || pending} onClick={upload} className={btnLight}>
            {current ? "Replace" : "Upload"}
          </button>
          {current && (
            <button
              disabled={pending}
              onClick={() => confirm("Remove this form and use FIU Art + Art History's standard contract?") && run(() => saveOwnContract(id, null), "Removed. The standard form is used.")}
              className="text-xs text-muted underline"
            >
              Use the standard form instead
            </button>
          )}
        </div>
      )}
      <Msg error={error} done={done} />
    </div>
  );
}

/* ---------- Duties and learning outcomes (owner) ---------- */

const newKey = () => Math.random().toString(36).slice(2, 10);

export function PlanEditor({ id, initialDuties, initialPlan, signed, start, end }: { id: string; initialDuties: string; initialPlan: PlanItem[]; signed: boolean; start: string; end: string }) {
  const [duties, setDuties] = useState(initialDuties);
  const [plan, setPlan] = useState<PlanItem[]>(initialPlan.length ? initialPlan : [{ key: newKey(), text: "", due: null, board: true }]);
  const { pending, error, done, run } = useAct();
  const setItem = (n: number, p: Partial<PlanItem>) => setPlan(plan.map((x, k) => (k === n ? { ...x, ...p } : x)));
  const move = (n: number, d: -1 | 1) => {
    const next = [...plan];
    const [x] = next.splice(n, 1);
    next.splice(n + d, 0, x);
    setPlan(next);
  };
  return (
    <div className="space-y-4">
      {signed && (
        <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200">
          The contract is already signed. Changes here change the contract too, so tell the intern if they need a new copy for their department.
        </p>
      )}
      <label className="block text-sm">
        <b>Description of the internship</b> <span className="text-muted">(a paragraph or two; it opens the duties box on the contract)</span>
        <textarea
          value={duties}
          onChange={(e) => setDuties(e.target.value)}
          rows={5}
          placeholder="Victoria will manage ARRAE's Instagram during the Fall semester as part of the gallery team. Her primary objective is to help refine our audience strategy…"
          className={field}
        />
      </label>

      <div className="text-sm">
        <b>Key responsibilities and learning outcomes</b>{" "}
        <span className="text-muted">(one per line; they print under the description. Tick &ldquo;Board&rdquo; to make it a task with a due date.)</span>
        <div className="mt-2 space-y-2">
          {plan.map((p, n) => (
            <div key={p.key} className="flex flex-wrap items-center gap-2">
              <span className="w-5 text-right text-xs text-muted">{n + 1}.</span>
              <input value={p.text} onChange={(e) => setItem(n, { text: e.target.value })} placeholder="Build a content bank before launching the semester strategy" className="min-w-[240px] flex-1 rounded-md bg-white px-2 py-1.5 ring-1 ring-line" />
              <label className="flex items-center gap-1 text-xs">
                <input type="checkbox" checked={p.board} onChange={(e) => setItem(n, { board: e.target.checked })} />
                Board
              </label>
              <input
                type="date"
                value={p.due ?? ""}
                min={start}
                max={end}
                disabled={!p.board}
                onChange={(e) => setItem(n, { due: e.target.value || null })}
                className="rounded-md bg-white px-2 py-1 text-xs ring-1 ring-line disabled:opacity-40"
                title="Due date"
              />
              <button type="button" disabled={n === 0} onClick={() => move(n, -1)} className="text-xs text-muted disabled:opacity-30" title="Move up">
                ↑
              </button>
              <button type="button" disabled={n === plan.length - 1} onClick={() => move(n, 1)} className="text-xs text-muted disabled:opacity-30" title="Move down">
                ↓
              </button>
              <button type="button" onClick={() => setPlan(plan.filter((_, k) => k !== n))} className="text-xs text-muted hover:text-rose-700" title="Remove">
                ✕
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setPlan([...plan, { key: newKey(), text: "", due: null, board: true }])} className="mt-2 text-xs underline">
          + Add a line
        </button>
      </div>

      <div>
        <button
          disabled={pending}
          onClick={() =>
            run(
              () => savePlan(id, { duties, plan }),
              (r) => (r.added ? `Saved. ${r.added} new ${r.added === 1 ? "card is" : "cards are"} on the intern's board, and they got an email.` : "Saved."),
            )
          }
          className={btn}
        >
          {pending ? "Saving…" : "Save duties and learning outcomes"}
        </button>
        <Msg error={error} done={done} />
      </div>
    </div>
  );
}

function Step({ done, n, text }: { done: boolean; n: number; text: string }) {
  return (
    <li className="flex items-start gap-2">
      <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${done ? "bg-emerald-600 text-white" : "bg-white ring-1 ring-line"}`}>{done ? "✓" : n}</span>
      <span className={done ? "" : "text-muted"}>{text}</span>
    </li>
  );
}

/* ---------- Onboarding: the intern ---------- */

export function Onboarding({
  id,
  fiu,
  initial,
  signedAt,
  canEdit,
  form,
  arraeSigned,
}: {
  id: string;
  fiu: boolean;
  initial: { pantherId: string; studentEmail: string; phone: string; course: string; credits: number | null };
  signedAt: string | null;
  canEdit: boolean;
  form: { name: string; note: string | null; at: string } | null;
  arraeSigned: string | null;
}) {
  const [v, setV] = useState(initial);
  const [sig, setSig] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const { pending, error, done, run } = useAct();
  const locked = !!signedAt || !canEdit;
  return (
    <div className="space-y-5">
      <section>
        <h3 className="font-display text-xl">1. Your details</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {fiu && (
            <label className="block text-sm">
              Panther ID (7 digits)
              <input disabled={locked} inputMode="numeric" value={v.pantherId} onChange={(e) => setV({ ...v, pantherId: e.target.value })} className={field} />
            </label>
          )}
          {fiu && (
            <label className="block text-sm">
              FIU email
              <input disabled={locked} type="email" value={v.studentEmail} onChange={(e) => setV({ ...v, studentEmail: e.target.value })} placeholder="abc123@fiu.edu" className={field} />
            </label>
          )}
          <label className="block text-sm">
            Phone
            <input disabled={locked} type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} className={field} />
          </label>
          {fiu && (
            <label className="block text-sm">
              Course
              <select disabled={locked} value={v.course} onChange={(e) => setV({ ...v, course: e.target.value })} className={field}>
                <option value="">Pick your course</option>
                {COURSES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {fiu && (
            <label className="block text-sm">
              Credits
              <select disabled={locked} value={v.credits ?? ""} onChange={(e) => setV({ ...v, credits: e.target.value === "" ? null : Number(e.target.value) })} className={field}>
                <option value="">Pick your credits</option>
                {CREDIT_OPTIONS.map((c) => (
                  <option key={c.credits} value={c.credits}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {!locked && (
          <button disabled={pending} onClick={() => run(() => saveMyDetails(id, { ...v }), "Saved.")} className={`${btnLight} mt-3`}>
            Save my details
          </button>
        )}
      </section>

      {fiu && canEdit && (
        <section>
          <h3 className="font-display text-xl">2. Upload your department&apos;s internship contract</h3>
          <p className="mt-1 text-sm text-muted">
            Upload the blank contract PDF your professor or department gave you. The portal fills it in for you. If you don&apos;t have one, skip this step and we use FIU Art + Art History&apos;s standard contract.
          </p>
          <OwnContractUpload id={id} current={form} locked={!!arraeSigned} who="intern" />
        </section>
      )}

      {fiu && canEdit && (
        <section>
          <h3 className="font-display text-xl">3. Sign the contract and send it to your department</h3>
          {signedAt ? (
            <div className="mt-1 text-sm">
              <p className="text-emerald-800">You signed on {signedAt}. ✓</p>
              <p className="mt-1 text-muted">Now download it and email it to your professor or department for their signatures.</p>
              <a href={`/api/interns/${id}/contract`} className={`${btn} mt-2 inline-block`}>
                Download my contract (PDF)
              </a>
            </div>
          ) : !arraeSigned ? (
            <p className="mt-1 text-sm text-muted">
              Next, ARRAE adds your duties and learning outcomes to the contract and signs it. You&apos;ll get an email when it&apos;s ready for your signature.
            </p>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted">
                ARRAE added your duties and signed on {arraeSigned}.{" "}
                <a href={`/api/interns/${id}/contract`} target="_blank" rel="noreferrer" className="underline">
                  Open the filled contract
                </a>{" "}
                and check it. Then sign below. After that, download it and email it to your department.
              </p>
              <div className="mt-2 max-w-md">
                <SignaturePad onChange={setSig} height={130} />
              </div>
              <label className="mt-2 flex items-start gap-2 text-sm">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1" />
                I checked my details and agree to sign my internship contract electronically.
              </label>
              <button
                disabled={!sig || !agree || pending}
                onClick={() =>
                  run(async () => {
                    const r = await saveMyDetails(id, { ...v });
                    if (!r.ok) return r;
                    return signContractAsIntern(id, sig!);
                  }, "Signed. Now download it and send it to your department.")
                }
                className={`${btn} mt-2`}
              >
                Sign the contract
              </button>
            </>
          )}
        </section>
      )}
      <Msg error={error} done={done} />
    </div>
  );
}

/* ---------- Journal (the intern writes, others read) ---------- */

export function JournalWeek({ id, week, label, initial, canEdit, dayLines }: { id: string; week: string; label: string; initial: string; canEdit: boolean; dayLines: string[] }) {
  const [text, setText] = useState(initial);
  const [open, setOpen] = useState(false);
  const { pending, error, done, run } = useAct();
  return (
    <li className="rounded-lg bg-white p-3 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        {canEdit && !open && (
          <button onClick={() => setOpen(true)} className="text-xs underline">
            {initial ? "Edit" : "Write this week's reflection"}
          </button>
        )}
      </div>
      {open ? (
        <div className="mt-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder="What did you accomplish this week? What did you learn? Anything you'd like to do differently?" className={field} />
          <div className="mt-2 flex gap-2">
            <button disabled={pending} onClick={() => run(() => saveJournal(id, week, text), () => setOpen(false))} className={btn}>
              Save
            </button>
            <button onClick={() => setOpen(false)} className={btnLight}>
              Cancel
            </button>
          </div>
        </div>
      ) : initial ? (
        <p className="mt-1 whitespace-pre-wrap text-sm">{initial}</p>
      ) : (
        <p className="mt-1 text-xs text-muted">No reflection yet.</p>
      )}
      {dayLines.length > 0 && (
        <ul className="mt-2 space-y-0.5 border-t border-line pt-2 text-xs text-muted">
          {dayLines.map((l, n) => (
            <li key={n}>{l}</li>
          ))}
        </ul>
      )}
      <Msg error={error} done={done} />
    </li>
  );
}

/* ---------- Final report (intern) ---------- */

export function ReportEditor({ id, initial, finishedAt, fiu, canEdit }: { id: string; initial: string; finishedAt: string | null; fiu: boolean; canEdit: boolean }) {
  const [text, setText] = useState(initial);
  const { pending, error, done, run } = useAct();
  const words = wordCount(text);
  if (!canEdit)
    return initial ? (
      <div>
        <p className="text-xs text-muted">
          {wordCount(initial)} words · {finishedAt ? `finished ${finishedAt}` : "draft"}
        </p>
        <p className="mt-2 whitespace-pre-wrap text-sm">{initial}</p>
      </div>
    ) : (
      <p className="text-sm text-muted">Not started yet.</p>
    );
  return (
    <div>
      <p className="text-sm text-muted">Summarize your overall internship experience{fiu ? ": FIU asks for 500 words or more" : ""}. It saves as a draft until you click &ldquo;It&apos;s finished&rdquo;.</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={16} className={`${field} mt-2 leading-relaxed`} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs ${fiu && words < 500 ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>{words} words</span>
        <button disabled={pending} onClick={() => run(() => saveFinalReport(id, text, false), "Draft saved.")} className={btnLight}>
          Save draft
        </button>
        <button disabled={pending || (fiu && words < 500)} onClick={() => run(() => saveFinalReport(id, text, true), "Saved as finished. ARRAE has been told.")} className={btn}>
          It&apos;s finished
        </button>
        {finishedAt && <span className="text-xs text-emerald-800">Finished {finishedAt}</span>}
      </div>
      <Msg error={error} done={done} />
    </div>
  );
}

/* ---------- Supervisor evaluation (owner only) ---------- */

export function EvaluationEditor({ id, initial, signedAt, savedSignature }: { id: string; initial: string; signedAt: string | null; savedSignature: string | null }) {
  const [text, setText] = useState(initial);
  const [sig, setSig] = useState<string | null>(savedSignature);
  const [editing, setEditing] = useState(!signedAt);
  const { pending, error, done, run } = useAct();
  if (!editing)
    return (
      <div>
        <p className="text-xs text-emerald-800">Signed {signedAt}. It prints on page 2 of FIU&apos;s contract.</p>
        <p className="mt-2 whitespace-pre-wrap text-sm">{initial}</p>
        <button onClick={() => run(() => signEvaluation(id, text, null), () => setEditing(true))} className={`${btnLight} mt-2`}>
          Edit (takes your signature off until you sign again)
        </button>
        <Msg error={error} done={done} />
      </div>
    );
  return (
    <div>
      <p className="text-sm text-muted">Only you can see this. It prints on page 2 of FIU&apos;s contract (&ldquo;Internship Supervisor&apos;s Evaluation&rdquo;), which is 50% of the intern&apos;s grade. FIU&apos;s box fits about 350 words; anything longer continues on an extra page.</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} className={`${field} mt-2 leading-relaxed`} placeholder="Strengths, growth over the semester, reliability, quality of work, what they contributed to the gallery…" />
      <p className="mt-1 text-xs text-muted">{wordCount(text)} words</p>
      <div className="mt-2 flex gap-2">
        <button disabled={pending} onClick={() => run(() => saveEvaluation(id, text), "Draft saved.")} className={btnLight}>
          Save draft
        </button>
      </div>
      <div className="mt-4 max-w-md">
        <p className="text-sm font-medium">Sign the evaluation</p>
        <SignaturePad initial={savedSignature} onChange={setSig} height={120} />
      </div>
      <button disabled={!sig || !text.trim() || pending} onClick={() => run(() => signEvaluation(id, text, sig), () => setEditing(false))} className={`${btn} mt-2`}>
        Sign and finish the evaluation
      </button>
      <Msg error={error} done={done} />
    </div>
  );
}
