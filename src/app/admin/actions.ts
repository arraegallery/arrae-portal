"use server";

import { and, asc, eq, gt, inArray, isNull, lt, desc, like, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { fillArraeBios } from "@/lib/arrae-bio-auto";
import { db, schema as s } from "@/db";
import { requireOwner, requireTeam } from "@/lib/team";
import { APPLICATION_STATUSES, WORK_STATUSES, type ApplicationStatus, type WorkStatus } from "@/lib/status";
import { ensureApplication } from "@/lib/applications";
import { notifyNewMessage, portalUrl } from "@/lib/notify";
import { nudgeContent } from "@/lib/apply-nudge";
import { parseAmount } from "@/lib/amount";
import { ARTIST_ONBOARDING, SHOW_ONBOARDING, readOnboarding } from "@/lib/onboarding";
import { recordWorkChanges, TRACKED_FIELDS } from "@/lib/changes";
import { attachPhotos, createPhotoSlots, listPhotos, makeMainPhoto, removePhoto, worksByIds, type UploadedPhoto } from "@/lib/photos";
import { DIRECT_EMAIL_KIND, MORE_WORKS, directEmailBody } from "@/lib/direct-email";
import { personalize, renderEmail, renderText, sendEmails, type EmailContent } from "@/lib/email";
import { oneClickUrl, optedOut, unsubscribeUrl } from "@/lib/unsubscribe";
import { finalizeConflicts, type FinalizeWork } from "@/lib/finalize";
import { createInvite, inviteUrl, setInviteOff } from "@/lib/apply-invites";
import { getClosedShowIds, saveClosedShowIds } from "@/lib/closed-shows";
import { signedImageUrls } from "@/lib/images";
import { WALLS_KEY, layoutKey, parseLayout, parseWallSetup, remapLayout, type WallLayout, type WallSetup } from "@/lib/walls";

async function log(entry: { artistId?: string | null; workId?: string | null; showId?: string | null; kind: string; body: string; actor: string }) {
  await db.insert(s.activity).values(entry);
}

async function addToWaitlist(artistId: string, showId: string | null) {
  const [last] = await db.select({ rank: s.waitlist.rank }).from(s.waitlist).orderBy(desc(s.waitlist.rank)).limit(1);
  await db
    .insert(s.waitlist)
    .values({ artistId, rank: (last?.rank ?? 0) + 1, fromShowId: showId, since: new Date().toISOString().slice(0, 10) })
    .onConflictDoNothing();
}

async function removeFromWaitlist(artistId: string) {
  const [row] = await db.delete(s.waitlist).where(eq(s.waitlist.artistId, artistId)).returning();
  if (row) await db.update(s.waitlist).set({ rank: sql`${s.waitlist.rank} - 1` }).where(gt(s.waitlist.rank, row.rank));
}

export async function setApplicationStatus(applicationId: string, status: ApplicationStatus) {
  const actor = await requireOwner();
  if (!APPLICATION_STATUSES.includes(status)) throw new Error("Unknown status");
  const [before] = await db.select({ status: s.applications.status }).from(s.applications).where(eq(s.applications.id, applicationId));
  if (before?.status === status) return;
  const [app] = await db
    .update(s.applications)
    // Any other decision closes an invitation to add more works.
    .set({ status, decidedAt: new Date(), ...(status === "Request other works" ? {} : { extraWorksLeft: 0 }) })
    .where(eq(s.applications.id, applicationId))
    .returning();
  if (!app) throw new Error("Application not found");
  if (status === "Waitlist") await addToWaitlist(app.artistId, app.showId);
  else if (status === "Selected" || status === "Not selected" || status === "Withdrawn") await removeFromWaitlist(app.artistId);
  await log({ artistId: app.artistId, showId: app.showId, kind: "status", body: `Application set to ${status}`, actor });
  // Accepted: write their ARRAE bio from their own bio, after this answer has gone back.
  if (status === "Selected") after(() => fillArraeBios([app.artistId]));
  revalidatePath("/admin", "layout");
}

export async function setWorkStatus(showId: string, workId: string, status: WorkStatus) {
  const actor = await requireOwner();
  if (!WORK_STATUSES.includes(status)) throw new Error("Unknown status");
  const [before] = await db
    .select({ status: s.showWorks.status })
    .from(s.showWorks)
    .where(and(eq(s.showWorks.showId, showId), eq(s.showWorks.workId, workId)));
  if (before?.status === status) return;
  const [row] = await db
    .update(s.showWorks)
    .set({ status, decidedAt: new Date() })
    .where(and(eq(s.showWorks.showId, showId), eq(s.showWorks.workId, workId)))
    .returning();
  if (!row) throw new Error("Work is not part of this show");
  const [work] = await db.select({ artistId: s.works.artistId, title: s.works.title }).from(s.works).where(eq(s.works.id, workId));
  await log({ artistId: work?.artistId, workId, showId, kind: "status", body: `"${work?.title}" set to ${status}`, actor });
  revalidatePath("/admin", "layout");
}

/** A private curator note on an artist, or on one of their works when workId is given. */
export async function addNote(artistId: string, body: string, showId?: string, workId?: string) {
  const actor = (await requireTeam()).email;
  const text = body.trim();
  if (!text) return;
  await log({ artistId, workId: workId ?? null, showId: showId ?? null, kind: "note", body: text.slice(0, 4000), actor });
  revalidatePath("/admin", "layout");
}

export async function moveOnWaitlist(artistId: string, direction: "up" | "down") {
  await requireOwner();
  const [me] = await db.select().from(s.waitlist).where(eq(s.waitlist.artistId, artistId));
  if (!me) return;
  const [other] =
    direction === "up"
      ? await db.select().from(s.waitlist).where(lt(s.waitlist.rank, me.rank)).orderBy(desc(s.waitlist.rank)).limit(1)
      : await db.select().from(s.waitlist).where(gt(s.waitlist.rank, me.rank)).orderBy(asc(s.waitlist.rank)).limit(1);
  if (!other) return;
  await db.transaction(async (tx) => {
    await tx.update(s.waitlist).set({ rank: -1 }).where(eq(s.waitlist.artistId, me.artistId));
    await tx.update(s.waitlist).set({ rank: me.rank }).where(eq(s.waitlist.artistId, other.artistId));
    await tx.update(s.waitlist).set({ rank: other.rank }).where(eq(s.waitlist.artistId, me.artistId));
  });
  revalidatePath("/admin/waitlist");
}

export async function updateWaitlistEntry(artistId: string, fields: { note?: string; carryForward?: boolean }) {
  const actor = await requireOwner();
  await db.update(s.waitlist).set(fields).where(eq(s.waitlist.artistId, artistId));
  if (fields.note !== undefined) await log({ artistId, kind: "waitlist", body: `Waitlist note: ${fields.note}`, actor });
  revalidatePath("/admin/waitlist");
}

export async function removeFromWaitlistAction(artistId: string) {
  const actor = await requireOwner();
  await removeFromWaitlist(artistId);
  await log({ artistId, kind: "waitlist", body: "Removed from waitlist", actor });
  revalidatePath("/admin", "layout");
}

// ---- Sandbox: a private scratch space per show. Nothing here is a decision. ----

/** Saves the gallery's wall measurements for the sandbox's to-scale view. */
/** `remap[old wall index]` = new index (or null if removed), so every show's arrangement follows its walls. */
export async function saveWallSetup(setup: WallSetup, remap?: (number | null)[]) {
  await requireOwner();
  const value = JSON.stringify(parseWallSetup(JSON.stringify({ ...setup, measured: true })));
  await db.insert(s.appSettings).values({ key: WALLS_KEY, value }).onConflictDoUpdate({ target: s.appSettings.key, set: { value } });
  if (remap && remap.some((to, i) => to !== i)) {
    const saved = await db.select().from(s.appSettings).where(like(s.appSettings.key, "sandbox_layout:%"));
    for (const row of saved) {
      const next = JSON.stringify(remapLayout(parseLayout(row.value), remap));
      if (next !== row.value) await db.update(s.appSettings).set({ value: next }).where(eq(s.appSettings.key, row.key));
    }
  }
  revalidatePath("/admin/sandbox", "layout");
  revalidatePath("/admin/s", "layout");
}

/** Saves where every work sits on the sandbox's to-scale wall for one show; null clears it so works line up again. */
export async function saveSandboxLayout(showId: string, layout: WallLayout | null) {
  await requireOwner();
  const key = layoutKey(showId);
  if (!layout) {
    await db.delete(s.appSettings).where(eq(s.appSettings.key, key));
    return;
  }
  const clean = parseLayout(JSON.stringify(layout));
  for (const id of Object.keys(clean)) clean[id] = { wall: clean[id].wall, x: Math.round(clean[id].x * 2) / 2, y: Math.round(clean[id].y * 2) / 2 };
  const value = JSON.stringify(clean);
  await db.insert(s.appSettings).values({ key, value }).onConflictDoUpdate({ target: s.appSettings.key, set: { value } });
}

export async function addToSandbox(showId: string, workId: string) {
  await requireOwner();
  const [last] = await db
    .select({ position: s.sandboxItems.position })
    .from(s.sandboxItems)
    .where(eq(s.sandboxItems.showId, showId))
    .orderBy(desc(s.sandboxItems.position))
    .limit(1);
  await db
    .insert(s.sandboxItems)
    .values({ showId, workId, position: (last?.position ?? -1) + 1 })
    .onConflictDoNothing();
  revalidatePath("/admin", "layout");
}

export async function removeFromSandbox(showId: string, workId: string) {
  await requireOwner();
  await db.delete(s.sandboxItems).where(and(eq(s.sandboxItems.showId, showId), eq(s.sandboxItems.workId, workId)));
  revalidatePath("/admin", "layout");
}

export async function reorderSandbox(showId: string, workIds: string[]) {
  await requireOwner();
  await db.transaction(async (tx) => {
    for (const [position, workId] of workIds.entries()) {
      await tx
        .update(s.sandboxItems)
        .set({ position })
        .where(and(eq(s.sandboxItems.showId, showId), eq(s.sandboxItems.workId, workId)));
    }
  });
}

export async function setSandboxNote(showId: string, workId: string, note: string) {
  await requireOwner();
  await db
    .update(s.sandboxItems)
    .set({ note: note.trim().slice(0, 2000) || null })
    .where(and(eq(s.sandboxItems.showId, showId), eq(s.sandboxItems.workId, workId)));
}

/**
 * Make sandbox works "possible choices" for the show: they join the show's review board
 * as Shortlist (private; artists see "Under review"). Works already decided keep their decision.
 */
export async function promoteFromSandbox(showId: string, workIds: string[]) {
  const actor = await requireOwner();
  if (!workIds.length) return;
  const existing = await db
    .select({ workId: s.showWorks.workId, status: s.showWorks.status })
    .from(s.showWorks)
    .where(and(eq(s.showWorks.showId, showId), inArray(s.showWorks.workId, workIds)));
  const has = new Map(existing.map((e) => [e.workId, e.status]));
  const open: WorkStatus[] = ["Submitted", "In review", "Requested"];
  const toInsert = workIds.filter((id) => !has.has(id));
  const toUpdate = workIds.filter((id) => open.includes(has.get(id) as WorkStatus));
  if (toInsert.length)
    await db.insert(s.showWorks).values(toInsert.map((workId) => ({ showId, workId, status: "Shortlist" as const, decidedAt: new Date() })));
  if (toUpdate.length)
    await db
      .update(s.showWorks)
      .set({ status: "Shortlist", decidedAt: new Date() })
      .where(and(eq(s.showWorks.showId, showId), inArray(s.showWorks.workId, toUpdate)));
  const works = await db.select({ id: s.works.id, artistId: s.works.artistId, title: s.works.title }).from(s.works).where(inArray(s.works.id, [...toInsert, ...toUpdate].length ? [...toInsert, ...toUpdate] : ["-"]));
  for (const w of works) await log({ artistId: w.artistId, workId: w.id, showId, kind: "status", body: `"${w.title}" made a possible choice from the sandbox`, actor });
  revalidatePath("/admin", "layout");
}

/** Accept a first-time artist for a show (their application becomes Selected), creating the application if they never sent one. */
export async function acceptArtistForShow(showId: string, artistId: string) {
  await requireOwner();
  const appId = await ensureApplication(artistId, showId);
  await setApplicationStatus(appId, "Selected");
}

/** What the sandbox finalize check sees, worked out on the server so it can't be skipped. */
async function sandboxFinalizeWorks(showId: string): Promise<FinalizeWork[]> {
  const ids = (await db.select({ id: s.sandboxItems.workId }).from(s.sandboxItems).where(eq(s.sandboxItems.showId, showId))).map((r) => r.id);
  if (!ids.length) return [];
  const works = await db.select({ id: s.works.id, title: s.works.title, artistId: s.works.artistId }).from(s.works).where(inArray(s.works.id, ids));
  const artistIds = [...new Set(works.map((w) => w.artistId).filter((x): x is string => !!x))];
  if (!artistIds.length) return works.map((w) => ({ ...w, artistName: "Unknown artist", artistKind: "new" as const, application: null }));
  const [artists, apps, pastWorks] = await Promise.all([
    db.select({ id: s.artists.id, name: s.artists.name, collection: s.artists.shopifyCollectionHandle }).from(s.artists).where(inArray(s.artists.id, artistIds)),
    db.select({ id: s.applications.id, artistId: s.applications.artistId, showId: s.applications.showId, status: s.applications.status }).from(s.applications).where(inArray(s.applications.artistId, artistIds)),
    db
      .select({ artistId: s.works.artistId })
      .from(s.showWorks)
      .innerJoin(s.works, eq(s.works.id, s.showWorks.workId))
      .where(and(inArray(s.works.artistId, artistIds), eq(s.showWorks.status, "Selected"), ne(s.showWorks.showId, showId))),
  ]);
  const name = new Map(artists.map((a) => [a.id, a.name]));
  const roster = new Set([
    ...artists.filter((a) => a.collection).map((a) => a.id),
    ...apps.filter((a) => a.status === "Selected" && a.showId !== showId).map((a) => a.artistId),
    ...pastWorks.map((x) => x.artistId!),
  ]);
  const here = new Map(apps.filter((a) => a.showId === showId).map((a) => [a.artistId, { id: a.id, status: a.status }]));
  return works.map((w) => ({
    id: w.id,
    title: w.title,
    artistId: w.artistId,
    artistName: (w.artistId && name.get(w.artistId)) || "Unknown artist",
    artistKind: w.artistId && roster.has(w.artistId) ? ("roster" as const) : ("new" as const),
    application: (w.artistId && here.get(w.artistId)) || null,
  }));
}

/**
 * Finalize a show from its sandbox. The sandbox is the single source of truth:
 * - every work in the sandbox becomes Selected for the show;
 * - every first-time artist in it is accepted (their application, created if need be, becomes Selected);
 * - works Selected for the show that aren't in the sandbox become "Not included";
 * - a Selected application from an artist with nothing in the sandbox goes back to Shortlist ("Under review").
 * Artists still see nothing until decisions are released.
 */
export async function finalizeSandbox(showId: string) {
  const actor = await requireOwner();
  let works = await sandboxFinalizeWorks(showId);
  if (!works.length) throw new Error("The sandbox is empty");
  const conflicts = finalizeConflicts(works);
  if (conflicts.length) {
    for (const c of conflicts) await ensureApplication(c.artistId, showId);
    works = await sandboxFinalizeWorks(showId);
  }
  const ids = works.map((w) => w.id);
  const existing = new Set(
    (await db.select({ id: s.showWorks.workId }).from(s.showWorks).where(and(eq(s.showWorks.showId, showId), inArray(s.showWorks.workId, ids)))).map((r) => r.id),
  );
  const now = new Date();
  const toInsert = ids.filter((id) => !existing.has(id));
  if (toInsert.length) await db.insert(s.showWorks).values(toInsert.map((workId) => ({ showId, workId, status: "Selected" as const, decidedAt: now })));
  if (existing.size)
    await db
      .update(s.showWorks)
      .set({ status: "Selected", decidedAt: now })
      .where(and(eq(s.showWorks.showId, showId), inArray(s.showWorks.workId, [...existing]), ne(s.showWorks.status, "Selected")));
  // Anyone who applied to this show and has a work selected now has their application Selected too,
  // so the application and its works agree when decisions are released.
  const openApps = new Map(works.filter((w) => w.application && w.application.status !== "Selected").map((w) => [w.application!.id, w.artistId!]));
  if (openApps.size) {
    await db.update(s.applications).set({ status: "Selected", decidedAt: now }).where(inArray(s.applications.id, [...openApps.keys()]));
    for (const artistId of new Set(openApps.values())) await removeFromWaitlist(artistId);
  }
  // Anything marked elsewhere that isn't in the sandbox no longer counts.
  const inList = (xs: string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);
  const dropped = await db
    .update(s.showWorks)
    .set({ status: "Not included", decidedAt: now })
    .where(and(eq(s.showWorks.showId, showId), inArray(s.showWorks.status, ["Selected", "Requested"]), sql`${s.showWorks.workId} not in (${inList(ids)})`))
    .returning({ workId: s.showWorks.workId });
  const inSandbox = [...new Set(works.map((w) => w.artistId).filter((x): x is string => !!x))];
  const reopened = inSandbox.length
    ? await db
        .update(s.applications)
        .set({ status: "Shortlist" })
        .where(and(eq(s.applications.showId, showId), eq(s.applications.status, "Selected"), sql`${s.applications.artistId} not in (${inList(inSandbox)})`))
        .returning({ artistId: s.applications.artistId })
    : [];
  for (const r of reopened) await log({ artistId: r.artistId, showId, kind: "status", body: "Application back to Shortlist: nothing of theirs is in the finalized sandbox", actor });
  const extra = [
    conflicts.length ? `${conflicts.length} first-time artist${conflicts.length === 1 ? "" : "s"} accepted` : "",
    dropped.length ? `${dropped.length} work${dropped.length === 1 ? "" : "s"} outside the sandbox marked Not included` : "",
  ].filter(Boolean);
  await log({ showId, kind: "show", body: `Finalized from the sandbox: ${ids.length} works selected${extra.length ? `; ${extra.join("; ")}` : ""}`, actor });
  // Everyone in the show is accepted: write the ARRAE bios still missing, after this answer has gone back.
  after(() => fillArraeBios(inSandbox));
  revalidatePath("/admin", "layout");
  return ids.length;
}

/** The big photo and description for the sandbox's work details panel. */
export async function sandboxWorkDetails(workId: string) {
  await requireOwner();
  const [[img], [w]] = await Promise.all([
    db.select().from(s.workImages).where(and(eq(s.workImages.workId, workId), eq(s.workImages.position, 0))),
    db.select({ description: s.works.description, year: s.works.year }).from(s.works).where(eq(s.works.id, workId)),
  ]);
  const [full] = await signedImageUrls([img?.storagePath ?? null]);
  return { full, description: w?.description ?? null, year: w?.year ?? null };
}

export async function createShow(name: string, type: "Volume" | "Takeover" | "ARRAE Finds") {
  const actor = await requireOwner();
  const clean = name.trim().slice(0, 200);
  if (!clean) throw new Error("Give the show a name");
  if (!["Volume", "Takeover", "ARRAE Finds"].includes(type)) throw new Error("Unknown show type");
  const base = clean.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "show";
  let id = base;
  for (let n = 2; (await db.select({ id: s.shows.id }).from(s.shows).where(eq(s.shows.id, id))).length; n++) id = `${base}-${n}`;
  await db.insert(s.shows).values({ id, name: clean, type });
  await log({ showId: id, kind: "show", body: `Created ${type} "${clean}"`, actor });
  revalidatePath("/admin", "layout");
  return id;
}

// ---- Fixing submissions that landed in the wrong place ----

/** Move works (and optionally the artist's application) from one show to another. Decisions travel with them. */
export async function moveWorksToShow(fromShowId: string, toShowId: string, workIds: string[], applicationId?: string) {
  const actor = await requireOwner();
  if (fromShowId === toShowId || !workIds.length) return;
  const [target] = await db.select({ id: s.shows.id, name: s.shows.name }).from(s.shows).where(eq(s.shows.id, toShowId));
  if (!target) throw new Error("Unknown show");
  await db.transaction(async (tx) => {
    const already = await tx
      .select({ workId: s.showWorks.workId })
      .from(s.showWorks)
      .where(and(eq(s.showWorks.showId, toShowId), inArray(s.showWorks.workId, workIds)));
    const dupes = already.map((r) => r.workId);
    // Already in the target show: just drop the stray copy
    if (dupes.length) await tx.delete(s.showWorks).where(and(eq(s.showWorks.showId, fromShowId), inArray(s.showWorks.workId, dupes)));
    const rest = workIds.filter((id) => !dupes.includes(id));
    if (rest.length) await tx.update(s.showWorks).set({ showId: toShowId }).where(and(eq(s.showWorks.showId, fromShowId), inArray(s.showWorks.workId, rest)));
    if (applicationId) await tx.update(s.applications).set({ showId: toShowId }).where(eq(s.applications.id, applicationId));
  });
  const works = await db.select({ id: s.works.id, artistId: s.works.artistId, title: s.works.title }).from(s.works).where(inArray(s.works.id, workIds));
  for (const w of works) await log({ artistId: w.artistId, workId: w.id, showId: toShowId, kind: "move", body: `"${w.title}" moved to ${target.name}`, actor });
  revalidatePath("/admin", "layout");
}

/** Take works out of a show entirely (the works themselves are kept). */
export async function removeWorksFromShow(showId: string, workIds: string[]) {
  const actor = await requireOwner();
  if (!workIds.length) return;
  const works = await db.select({ id: s.works.id, artistId: s.works.artistId, title: s.works.title }).from(s.works).where(inArray(s.works.id, workIds));
  await db.delete(s.showWorks).where(and(eq(s.showWorks.showId, showId), inArray(s.showWorks.workId, workIds)));
  await db.delete(s.sandboxItems).where(and(eq(s.sandboxItems.showId, showId), inArray(s.sandboxItems.workId, workIds)));
  for (const w of works) await log({ artistId: w.artistId, workId: w.id, showId, kind: "move", body: `"${w.title}" taken out of this show`, actor });
  revalidatePath("/admin", "layout");
}

/**
 * Works that were submitted on someone else's behalf: give them to the right artist,
 * either an existing one or a new artist record. Returns the artist id.
 */
export async function reassignWorks(workIds: string[], to: { artistId: string } | { name: string; email: string }) {
  const actor = await requireOwner();
  if (!workIds.length) throw new Error("Pick at least one work");
  let artistId: string;
  if ("artistId" in to) {
    const [a] = await db.select({ id: s.artists.id }).from(s.artists).where(eq(s.artists.id, to.artistId));
    if (!a) throw new Error("Unknown artist");
    artistId = a.id;
  } else {
    const name = to.name.trim().slice(0, 200);
    const email = to.email.trim().toLowerCase().slice(0, 320);
    if (!name) throw new Error("Give the artist a name");
    const base = `art_${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "artist"}`;
    artistId = base;
    for (let n = 2; (await db.select({ id: s.artists.id }).from(s.artists).where(eq(s.artists.id, artistId))).length; n++) artistId = `${base}-${n}`;
    await db.insert(s.artists).values({ id: artistId, name, email });
    await log({ artistId, kind: "artist", body: `Artist record created (works submitted on their behalf)`, actor });
  }
  const works = await db.select({ id: s.works.id, artistId: s.works.artistId, title: s.works.title }).from(s.works).where(inArray(s.works.id, workIds));
  await db.update(s.works).set({ artistId }).where(inArray(s.works.id, workIds));
  const [target] = await db.select({ name: s.artists.name }).from(s.artists).where(eq(s.artists.id, artistId));
  for (const w of works) {
    await log({ artistId: w.artistId, workId: w.id, kind: "move", body: `"${w.title}" moved to artist ${target?.name}`, actor });
    await log({ artistId, workId: w.id, kind: "move", body: `"${w.title}" moved here from another artist record`, actor });
  }
  revalidatePath("/admin", "layout");
  return artistId;
}

// ---- Editing artist and work records ----

const clean = (v: unknown, max = 4000) => {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t.slice(0, max) : null;
};

export async function updateArtist(
  artistId: string,
  fields: Partial<Record<"name" | "email" | "phone" | "website" | "social" | "education" | "bio" | "arraeBio" | "internalNotes" | "shopifyCollectionHandle", string>> & {
    onboarding?: Record<string, unknown>;
  },
) {
  const actor = await requireOwner();
  const set: Partial<typeof s.artists.$inferInsert> = {};
  if (fields.name !== undefined) {
    const n = clean(fields.name, 200);
    if (!n) throw new Error("Name can't be empty");
    set.name = n;
  }
  if (fields.email !== undefined) set.email = (clean(fields.email, 320) ?? "").toLowerCase();
  for (const k of ["phone", "website", "social", "education", "shopifyCollectionHandle"] as const) if (fields[k] !== undefined) set[k] = clean(fields[k], 500);
  for (const k of ["bio", "arraeBio", "internalNotes"] as const) if (fields[k] !== undefined) set[k] = clean(fields[k], 10000);
  if (fields.onboarding) set.onboarding = fields.onboarding;
  if (!Object.keys(set).length) return;
  await db.update(s.artists).set(set).where(eq(s.artists.id, artistId));
  await log({ artistId, kind: "edit", body: `Profile edited: ${Object.keys(set).join(", ")}`, actor });
  revalidatePath("/admin", "layout");
}

/** Tick or untick one onboarding step, for the artist overall (showId null) or for one show. */
export async function setOnboardingStep(artistId: string, key: string, showId: string | null, done: boolean) {
  const actor = await requireOwner();
  const allowed = showId ? SHOW_ONBOARDING.map(([k]) => k as string) : ARTIST_ONBOARDING.map(([k]) => k as string);
  if (!allowed.includes(key)) throw new Error("Unknown onboarding step");
  const [a] = await db.select({ onboarding: s.artists.onboarding }).from(s.artists).where(eq(s.artists.id, artistId));
  if (!a) throw new Error("Unknown artist");
  const ob = { ...readOnboarding(a.onboarding) };
  if (showId) ob.shows = { ...(ob.shows ?? {}), [showId]: { ...(ob.shows?.[showId] ?? {}), [key]: done } };
  else ob[key] = done;
  await db.update(s.artists).set({ onboarding: ob }).where(eq(s.artists.id, artistId));
  const label = [...ARTIST_ONBOARDING, ...SHOW_ONBOARDING].find(([k]) => k === key)?.[1] ?? key;
  await log({ artistId, showId, kind: "onboarding", body: `${label}: ${done ? "done" : "not done"}`, actor });
  revalidatePath(`/admin/artists/${artistId}`);
  return ob;
}

/** Put existing works (say, shown before and still available) forward for another show. */
export async function addWorksToShow(workIds: string[], showId: string) {
  const actor = await requireOwner();
  if (!workIds.length) return;
  const [show] = await db.select({ id: s.shows.id, name: s.shows.name }).from(s.shows).where(eq(s.shows.id, showId));
  if (!show) throw new Error("Unknown show");
  const works = await db.select({ id: s.works.id, title: s.works.title, artistId: s.works.artistId }).from(s.works).where(inArray(s.works.id, workIds));
  await db.insert(s.showWorks).values(works.map((w) => ({ showId, workId: w.id, status: "Submitted" as const }))).onConflictDoNothing();
  for (const artistId of new Set(works.map((w) => w.artistId).filter((x): x is string => !!x))) await ensureApplication(artistId, showId);
  for (const w of works) await log({ artistId: w.artistId, workId: w.id, showId, kind: "move", body: `"${w.title}" put forward for ${show.name}`, actor });
  revalidatePath("/admin", "layout");
}

export async function updateWork(
  workId: string,
  fields: { title?: string; year?: string; medium?: string; category?: string; description?: string; price?: string; width?: string; height?: string; depth?: string; unit?: string; sold?: string; archived?: string },
) {
  const actor = await requireOwner();
  const num = (v?: string) => {
    if (v === undefined) return undefined;
    const t = v.trim();
    if (!t) return null;
    const n = parseAmount(t);
    if (!Number.isFinite(n) || n < 0) throw new Error(`"${v}" isn't a number`);
    return n;
  };
  const set: Partial<typeof s.works.$inferInsert> = {};
  if (fields.title !== undefined) set.title = clean(fields.title, 300) ?? "Untitled";
  for (const k of ["year", "medium", "category"] as const) if (fields[k] !== undefined) set[k] = clean(fields[k], 300);
  if (fields.description !== undefined) set.description = clean(fields.description, 10000);
  const price = num(fields.price);
  if (price !== undefined) set.priceUsd = price === null ? null : price.toFixed(2);
  for (const k of ["width", "height", "depth"] as const) {
    const v = num(fields[k]);
    if (v !== undefined) set[k] = v;
  }
  if (fields.unit !== undefined) set.unit = fields.unit === "cm" ? "cm" : "in";
  if (set.width !== undefined || set.height !== undefined) set.sizeConfidence = "high";
  const [before] = await db.select().from(s.works).where(eq(s.works.id, workId));
  if (!before) throw new Error("That work no longer exists");
  // "Sold" only changes when it flips, so re-saving keeps the original sold date.
  if (fields.sold !== undefined && !!fields.sold !== !!before.soldAt) set.soldAt = fields.sold ? new Date() : null;
  // Archived is separate from sold: a work can be both, and neither clears the other.
  if (fields.archived !== undefined && !!fields.archived !== !!before.archivedAt) {
    set.archivedAt = fields.archived ? new Date() : null;
    set.archivedBy = fields.archived ? actor : null;
  }
  if (!Object.keys(set).length) return;
  const [w] = await db.update(s.works).set(set).where(eq(s.works.id, workId)).returning({ artistId: s.works.artistId, title: s.works.title });
  const changed = await recordWorkChanges({ workId, artistId: w?.artistId ?? null, before, after: set, actor, role: "arrae" });
  if (changed.length) await log({ artistId: w?.artistId, workId, kind: "edit", body: `"${w?.title}" edited: ${changed.map((f) => TRACKED_FIELDS[f].toLowerCase()).join(", ")}`, actor });
  revalidatePath("/admin", "layout");
}

// ---- Messages to artists ----

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanMessage(m: EmailContent): EmailContent {
  const subject = m.subject?.trim().slice(0, 200) ?? "";
  const body = m.body?.trim().slice(0, 20000) ?? "";
  if (!subject) throw new Error("Add a subject");
  if (!body) throw new Error("Write a message");
  return { subject, body, heading: m.heading?.trim().slice(0, 200), buttonLabel: m.buttonLabel?.trim().slice(0, 60), buttonUrl: m.buttonUrl?.trim().slice(0, 1000) };
}

function compose(m: EmailContent, name: string, email: string) {
  const p: EmailContent = { ...m, subject: personalize(m.subject, name), heading: m.heading && personalize(m.heading, name), body: personalize(m.body, name), unsubscribeUrl: unsubscribeUrl(email) };
  return { subject: p.subject, html: renderEmail(p), text: renderText(p), oneClickUnsubscribe: oneClickUrl(email) };
}

/** Send the message to the signed-in admin only, addressed as the first chosen artist. */
export async function sendTestMessage(message: EmailContent, sampleArtistId?: string) {
  const actor = await requireOwner();
  const m = cleanMessage(message);
  const [sample] = sampleArtistId ? await db.select({ name: s.artists.name }).from(s.artists).where(eq(s.artists.id, sampleArtistId)) : [];
  const out = compose(m, sample?.name ?? "Artist", actor);
  const { failures } = await sendEmails([{ to: actor, ...out, subject: `[Test] ${out.subject}` }]);
  if (failures.length) throw new Error(`Test didn't send: ${failures[0].error}`);
  return actor;
}

/** Send one separate email to each chosen artist, so nobody sees anyone else's address. */
export async function sendMessageToArtists(artistIds: string[], message: EmailContent) {
  const actor = await requireOwner();
  const m = cleanMessage(message);
  const ids = [...new Set(artistIds)];
  if (!ids.length) throw new Error("Choose at least one artist");
  if (ids.length > 1000) throw new Error("That's more than 1,000 artists; send in smaller groups");
  const rows = await db.select({ id: s.artists.id, name: s.artists.name, email: s.artists.email }).from(s.artists).where(inArray(s.artists.id, ids));
  // One email per address, even if two artist records share it.
  const seen = new Set<string>();
  const recipients = rows.filter((r) => {
    const e = r.email.trim().toLowerCase();
    if (!EMAIL_RE.test(e) || seen.has(e)) return false;
    seen.add(e);
    return true;
  });
  const out = await optedOut(recipients.map((r) => r.email));
  const unsubscribed = recipients.filter((r) => out.has(r.email.trim().toLowerCase())).map((r) => r.name);
  const skipped = rows.filter((r) => !recipients.includes(r)).map((r) => r.name);
  const sending = recipients.filter((r) => !out.has(r.email.trim().toLowerCase()));
  const { sent, failures } = await sendEmails(sending.map((r) => ({ to: r.email.trim(), ...compose(m, r.name, r.email.trim()) })));
  const failed = new Set(failures.map((f) => f.to.toLowerCase()));
  const delivered = sending.filter((r) => !failed.has(r.email.trim().toLowerCase()));
  if (delivered.length) await db.insert(s.activity).values(delivered.map((r) => ({ artistId: r.id, kind: "email", body: `Email sent: "${m.subject}"`, actor })));
  await log({ kind: "email-batch", body: `"${m.subject}" sent to ${sent} artist${sent === 1 ? "" : "s"}${failures.length ? `, ${failures.length} failed` : ""}`, actor });
  revalidatePath("/admin/messages");
  return { sent, failed: failures.length, skipped, unsubscribed, firstError: failures[0]?.error ?? null };
}

// ---- ARRAE bios from the Shopify artist collections ----

/** Copies each artist collection's description into ARRAE bios that are still empty. Never overwrites. */
// ---- Conversations with artists ----

export async function sendMessageToArtist(artistId: string, body: string) {
  const actor = (await requireTeam()).email;
  const text = body.trim().slice(0, 5000);
  if (!text) throw new Error("Write a message first");
  const [artist] = await db.select({ id: s.artists.id, name: s.artists.name, email: s.artists.email }).from(s.artists).where(eq(s.artists.id, artistId));
  if (!artist) throw new Error("Unknown artist");
  const [row] = await db.insert(s.artistMessages).values({ artistId, sender: "arrae", body: text, actor, readByArraeAt: new Date() }).returning();
  if (artist.email.includes("@")) await notifyNewMessage({ to: artist.email.trim(), artistName: artist.name, preview: text });
  revalidatePath(`/admin/artists/${artistId}`);
  revalidatePath("/admin/inbox");
  return { id: row.id, sender: "arrae" as const, body: row.body, at: row.createdAt.toISOString(), read: true };
}

/** Emails one artist straight from the review page (replies go to hello@), and keeps a copy on their history. */
export async function emailArtist(artistId: string, subject: string, message: string, showId?: string, allowMoreWorks = false) {
  const actor = await requireOwner();
  const subj = subject.trim().slice(0, 200);
  const text = message.trim().slice(0, 10000);
  if (!subj) throw new Error("Add a subject");
  if (!text) throw new Error("Write a message first");
  const [artist] = await db.select({ id: s.artists.id, name: s.artists.name, email: s.artists.email }).from(s.artists).where(eq(s.artists.id, artistId));
  if (!artist) throw new Error("Unknown artist");
  const to = artist.email.trim();
  if (!to.includes("@")) throw new Error("This artist has no email address on file");
  let show: { id: string; name: string } | null = null;
  if (allowMoreWorks) {
    if (!showId) throw new Error("Open this from a show's review page to invite more works");
    [show] = await db.select({ id: s.shows.id, name: s.shows.name }).from(s.shows).where(eq(s.shows.id, showId));
    if (!show) throw new Error("Unknown show");
  }
  const invite = show
    ? `\n\nYou can add up to ${MORE_WORKS} more works to your application for ${show.name}. Sign in to your ARRAE studio with this email address (${to}), then put forward a past work or choose “Add a new work”.`
    : "";
  const content = {
    subject: personalize(subj, artist.name),
    body: personalize(text, artist.name) + invite,
    ...(show ? { buttonLabel: "Add your works", buttonUrl: portalUrl("/studio") } : {}),
  };
  const { sent, failures } = await sendEmails([{ to, subject: content.subject, html: renderEmail(content), text: renderText(content) }]);
  if (!sent) throw new Error(`The email didn't go out: ${failures[0]?.error ?? "unknown error"}`);
  let application: { id: string; status: ApplicationStatus; extraWorksLeft: number } | null = null;
  if (show) {
    const appId = await ensureApplication(artistId, show.id);
    [application] = await db
      .update(s.applications)
      .set({ status: "Request other works", decidedAt: new Date(), extraWorksLeft: MORE_WORKS })
      .where(eq(s.applications.id, appId))
      .returning({ id: s.applications.id, status: s.applications.status, extraWorksLeft: s.applications.extraWorksLeft });
    await log({ artistId, showId: show.id, kind: "status", body: `Asked for other works: the artist can add up to ${MORE_WORKS} more works`, actor });
    revalidatePath("/admin", "layout");
    revalidatePath("/studio");
  }
  const [row] = await db
    .insert(s.activity)
    .values({ artistId, showId: showId ?? null, kind: DIRECT_EMAIL_KIND, body: directEmailBody(content.subject, content.body, to), actor })
    .returning();
  revalidatePath(`/admin/artists/${artistId}`);
  return { entry: { id: row.id, body: row.body, actor, kind: row.kind, workId: null, createdAt: row.createdAt.toISOString() }, application };
}

/** Stops an invitation to add more works, so the artist can't add any more to this application. */
export async function stopMoreWorks(applicationId: string) {
  const actor = await requireOwner();
  const [app] = await db.update(s.applications).set({ extraWorksLeft: 0 }).where(eq(s.applications.id, applicationId)).returning();
  if (!app) throw new Error("Application not found");
  await log({ artistId: app.artistId, showId: app.showId, kind: "status", body: "Stopped the invitation to add more works", actor });
  revalidatePath("/admin", "layout");
  revalidatePath("/studio");
}

export async function markArtistMessagesRead(artistId: string) {
  await requireTeam();
  await db
    .update(s.artistMessages)
    .set({ readByArraeAt: new Date() })
    .where(and(eq(s.artistMessages.artistId, artistId), eq(s.artistMessages.sender, "artist"), isNull(s.artistMessages.readByArraeAt)));
}

// ---- Shows ----

/** A private link that lets someone apply to a show after its open call has closed. */
export async function createApplyInvite(showId: string, label: string) {
  const actor = await requireOwner();
  const [show] = await db.select({ id: s.shows.id, name: s.shows.name }).from(s.shows).where(eq(s.shows.id, showId));
  if (!show) throw new Error("That show doesn't exist");
  const invite = await createInvite(show.id, label, actor);
  await log({ showId: show.id, kind: "show", body: `Invite link made for late applications${invite.label ? ` (${invite.label})` : ""}`, actor });
  revalidatePath("/admin/shows");
  return { ...invite, url: inviteUrl(invite.token) };
}

export async function setApplyInviteOff(token: string, off: boolean) {
  const actor = await requireOwner();
  const invite = await setInviteOff(token, off);
  await log({ showId: invite.showId, kind: "show", body: `Invite link ${off ? "turned off" : "turned back on"}${invite.label ? ` (${invite.label})` : ""}`, actor });
  revalidatePath("/admin/shows");
}

type ShowFields = {
  name?: string;
  type?: string;
  opensOn?: string;
  closesOn?: string;
  applicationDeadline?: string;
  decisionsDueOn?: string;
  description?: string;
  openForSubmissions?: boolean;
  decisionsReleased?: boolean;
};

export async function updateShow(showId: string, fields: ShowFields) {
  const actor = await requireOwner();
  const date = (v?: string) => (v === undefined ? undefined : /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);
  const set: Partial<typeof s.shows.$inferInsert> = {};
  if (fields.name !== undefined) {
    const n = fields.name.trim().slice(0, 200);
    if (!n) throw new Error("Give the show a name");
    set.name = n;
  }
  if (fields.type !== undefined) {
    if (!["Volume", "Takeover", "ARRAE Finds"].includes(fields.type)) throw new Error("Unknown show type");
    set.type = fields.type as "Volume" | "Takeover" | "ARRAE Finds";
  }
  for (const k of ["opensOn", "closesOn", "applicationDeadline", "decisionsDueOn"] as const) {
    const d = date(fields[k]);
    if (d !== undefined) set[k] = d;
  }
  if (fields.description !== undefined) set.description = fields.description.trim().slice(0, 4000) || null;
  if (fields.openForSubmissions !== undefined) set.openForSubmissions = !!fields.openForSubmissions;
  if (fields.decisionsReleased !== undefined) set.decisionsReleased = !!fields.decisionsReleased;
  if (!Object.keys(set).length) return;
  await db.update(s.shows).set(set).where(eq(s.shows.id, showId));
  const notes = [
    set.openForSubmissions !== undefined ? (set.openForSubmissions ? "opened to artist submissions" : "closed to artist submissions") : "",
    set.decisionsReleased !== undefined ? (set.decisionsReleased ? "decisions released to artists" : "decisions hidden from artists") : "",
  ].filter(Boolean);
  await log({ showId, kind: "show", body: `Show ${notes.length ? notes.join(", ") : `details edited: ${Object.keys(set).join(", ")}`}`, actor });
  revalidatePath("/admin", "layout");
  revalidatePath("/studio", "layout");
}

/** Mark a show as over (or reopen it). A closed show leaves "Shows in motion" and moves to Past on the Shows page. */
export async function setShowClosed(showId: string, closed: boolean) {
  const actor = await requireOwner();
  const [show] = await db.select({ id: s.shows.id }).from(s.shows).where(eq(s.shows.id, showId));
  if (!show) throw new Error("Show not found");
  const ids = await getClosedShowIds();
  if (closed) ids.add(showId);
  else ids.delete(showId);
  await saveClosedShowIds(ids);
  await log({ showId, kind: "show", body: closed ? "Show marked as closed" : "Show reopened (no longer marked closed)", actor });
  revalidatePath("/admin", "layout");
}

/* Photos: owners change a work's photos; anyone on the team can see them or ask the artist for better ones. */

async function teamWork(workId: string, ownerOnly = true) {
  const actor = ownerOnly ? await requireOwner() : (await requireTeam()).email;
  const [work] = await db.select().from(s.works).where(eq(s.works.id, workId));
  if (!work) throw new Error("That work no longer exists");
  return { actor, work };
}

export async function getWorkPhotos(workId: string) {
  await teamWork(workId, false);
  return listPhotos(workId);
}

export async function prepareWorkPhotoUploads(workId: string, count: number) {
  await teamWork(workId);
  return createPhotoSlots(workId, count);
}

export async function addWorkPhotos(workId: string, images: UploadedPhoto[], asMain: boolean) {
  const { actor, work } = await teamWork(workId);
  await attachPhotos(workId, images, asMain);
  await db.insert(s.activity).values({ artistId: work.artistId, workId, kind: "edit", body: `Added ${images.length} photo${images.length === 1 ? "" : "s"} to "${work.title}"`, actor });
  revalidateWorkPages(work.artistId);
  return listPhotos(workId);
}

export async function makeWorkMainPhoto(workId: string, imageId: string) {
  const { work } = await teamWork(workId);
  await makeMainPhoto(workId, imageId);
  revalidateWorkPages(work.artistId);
  return listPhotos(workId);
}

export async function removeWorkPhoto(workId: string, imageId: string) {
  const { actor, work } = await teamWork(workId);
  await removePhoto(workId, imageId, false);
  await db.insert(s.activity).values({ artistId: work.artistId, workId, kind: "edit", body: `Removed a photo from "${work.title}"`, actor });
  revalidateWorkPages(work.artistId);
  return listPhotos(workId);
}

function revalidateWorkPages(artistId: string | null) {
  if (artistId) revalidatePath(`/admin/artists/${artistId}`);
  revalidatePath("/admin/review/[show]", "page");
  revalidatePath("/admin/sandbox/[show]", "page");
}

/** Asks the artist, in their message thread (and by email), for better photos of these works. */
export async function requestBetterPhotos(workIds: string[], note: string) {
  const actor = (await requireTeam()).email;
  const works = await worksByIds(workIds);
  if (!works.length) throw new Error("Choose at least one work");
  const artistIds = [...new Set(works.map((w) => w.artistId))];
  if (artistIds.length !== 1 || !artistIds[0]) throw new Error("Ask one artist at a time");
  const [artist] = await db.select().from(s.artists).where(eq(s.artists.id, artistIds[0]));
  const text = note.trim().slice(0, 2000);
  await db.update(s.works).set({ photosRequestedAt: new Date(), photosRequestNote: text || null }).where(inArray(s.works.id, works.map((w) => w.id)));
  const list = works.map((w) => `• ${w.title}`).join("\n");
  const body = `${text || "Could you send us better photos of these works?"}\n\n${list}\n\nYou can upload new photos from your studio: open the work and choose "Photos".`;
  const [row] = await db.insert(s.artistMessages).values({ artistId: artist.id, sender: "arrae", body, actor, readByArraeAt: new Date() }).returning();
  for (const w of works) await db.insert(s.activity).values({ artistId: artist.id, workId: w.id, kind: "note", body: `Asked for better photos of "${w.title}"`, actor });
  if (artist.email) await notifyNewMessage({ to: artist.email, artistName: artist.name, preview: body });
  revalidateWorkPages(artist.id);
  revalidatePath("/studio");
  return { id: row.id, sender: "arrae" as const, body: row.body, at: row.createdAt.toISOString(), read: true };
}

export async function clearPhotoRequest(workId: string) {
  const { work } = await teamWork(workId, false);
  await db.update(s.works).set({ photosRequestedAt: null, photosRequestNote: null }).where(eq(s.works.id, workId));
  revalidateWorkPages(work.artistId);
}

/** The partnership terms applicants must agree to. Saving new wording asks new applicants to agree to it. */
export async function saveApplicationTerms(text: string | null) {
  await requireOwner();
  const t = text?.trim() ?? "";
  if (!t) await db.delete(s.appSettings).where(eq(s.appSettings.key, "application_terms"));
  else await db.insert(s.appSettings).values({ key: "application_terms", value: t.slice(0, 30000) }).onConflictDoUpdate({ target: s.appSettings.key, set: { value: t.slice(0, 30000) } });
  revalidatePath("/admin/applications");
  revalidatePath("/apply/start");
}

/** Emails a reminder to finish the application to people who started one and haven't sent it. Skips anyone reminded in the last 20 hours. */
export async function nudgeApplicants(emails: string[]) {
  await requireOwner();
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()))].slice(0, 500);
  if (!wanted.length) return { sent: 0, skipped: 0 };
  const rows = await db.select().from(s.applicantSignups).where(inArray(s.applicantSignups.email, wanted));
  const recent = Date.now() - 20 * 3600_000;
  const out = await optedOut(rows.map((r) => r.email));
  const due = rows.filter((r) => !r.submittedAt && !out.has(r.email) && !(r.nudgedAt && r.nudgedAt.getTime() > recent));
  if (!due.length) return { sent: 0, skipped: wanted.length };
  const content = await nudgeContent();
  const r = await sendEmails(
    due.map((x) => {
      const c = { ...content, unsubscribeUrl: unsubscribeUrl(x.email) };
      return { to: x.email, subject: c.subject, html: renderEmail(c), text: renderText(c), oneClickUnsubscribe: oneClickUrl(x.email) };
    }),
  );
  const failed = new Set(r.failures.map((f) => f.to));
  const ok = due.filter((x) => !failed.has(x.email)).map((x) => x.email);
  if (ok.length)
    await db
      .update(s.applicantSignups)
      .set({ nudgedAt: new Date(), nudgeCount: sql`${s.applicantSignups.nudgeCount} + 1` })
      .where(inArray(s.applicantSignups.email, ok));
  revalidatePath("/admin/applications");
  return { sent: ok.length, skipped: wanted.length - ok.length };
}

/** "Write ARRAE bio" on the artist page: Claude writes it now from the artist's own bio (only fills an empty one). */
export async function writeArraeBioNow(artistId: string) {
  const actor = await requireOwner();
  const written = await fillArraeBios([artistId], actor);
  const [a] = await db.select({ arraeBio: s.artists.arraeBio }).from(s.artists).where(eq(s.artists.id, artistId));
  if (!written && !a?.arraeBio?.trim()) throw new Error("Claude couldn't write the bio this time. Try again in a minute, or use Copy bio prompt.");
  revalidatePath(`/admin/artists/${artistId}`);
  return a?.arraeBio ?? "";
}
