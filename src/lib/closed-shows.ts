import { eq } from "drizzle-orm";
import { db, schema as s } from "@/db";

/**
 * Shows ARRAE has marked as over, even when they have no closing date (the older Volumes and
 * takeovers were migrated without dates). Kept in app_settings so no migration is needed.
 */
export const CLOSED_SHOWS_KEY = "closed_shows";

export async function getClosedShowIds(): Promise<Set<string>> {
  const [row] = await db.select().from(s.appSettings).where(eq(s.appSettings.key, CLOSED_SHOWS_KEY));
  try {
    const ids = row ? JSON.parse(row.value) : [];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export async function saveClosedShowIds(ids: Set<string>) {
  const value = JSON.stringify([...ids].sort());
  await db.insert(s.appSettings).values({ key: CLOSED_SHOWS_KEY, value }).onConflictDoUpdate({ target: s.appSettings.key, set: { value } });
}

/** A show is over when it's marked closed, or its closing date has passed. */
export const isShowPast = (show: { id: string; closesOn: string | null }, closed: Set<string>, today: string) =>
  closed.has(show.id) || (!!show.closesOn && today > show.closesOn);
