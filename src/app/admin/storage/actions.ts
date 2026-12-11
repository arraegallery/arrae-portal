"use server";

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { IMAGE_BUCKET } from "@/lib/images";
import { r2Configured, r2Put, r2Size } from "@/lib/object-store";
import { supabaseAdmin } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/team";

type Obj = { name: string; size: number; type: string };

/** The files still kept in Supabase, in name order, after `after`. */
async function supabaseFiles(after: string, limit: number): Promise<Obj[]> {
  const rows = await db.execute<{ name: string; size: string | null; type: string | null }>(
    sql`select name, metadata->>'size' as size, metadata->>'mimetype' as type from storage.objects
        where bucket_id = ${IMAGE_BUCKET} and name > ${after} order by name limit ${limit}`,
  );
  return [...rows].map((r) => ({ name: r.name, size: Number(r.size ?? 0), type: r.type || "application/octet-stream" }));
}

export async function storageTotals() {
  await requireOwner();
  const [row] = await db.execute<{ files: string; bytes: string | null }>(
    sql`select count(*)::text as files, sum((metadata->>'size')::bigint)::text as bytes from storage.objects where bucket_id = ${IMAGE_BUCKET}`,
  );
  return { files: Number(row?.files ?? 0), bytes: Number(row?.bytes ?? 0) };
}

export type BatchResult = { ok: true; last: string; done: boolean; copied: number; already: number; bytes: number; failed: string[] } | { ok: false; error: string };

/** Copies the next few Supabase files into R2. Files already there (same size) are skipped. */
export async function copyBatch(after: string): Promise<BatchResult> {
  try {
    await requireOwner();
    if (!r2Configured()) return { ok: false, error: "Cloudflare R2 isn't set up yet. Add the four R2 settings in Vercel first." };
    const files = await supabaseFiles(after, 15);
    const bucket = supabaseAdmin().storage.from(IMAGE_BUCKET);
    let copied = 0, already = 0, bytes = 0;
    const failed: string[] = [];
    for (const f of files) {
      try {
        if ((await r2Size(f.name)) === f.size) {
          already++;
          continue;
        }
        const { data, error } = await bucket.download(f.name);
        if (!data) throw new Error(error?.message ?? "download failed");
        await r2Put(f.name, new Uint8Array(await data.arrayBuffer()), f.type);
        copied++;
        bytes += f.size;
      } catch (e) {
        console.error(`copy ${f.name}:`, e);
        failed.push(f.name);
      }
    }
    return { ok: true, last: files.at(-1)?.name ?? after, done: files.length < 15, copied, already, bytes, failed };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Deletes from Supabase the files that are safely in R2 (same size there). Uses the storage
 * API, never SQL, so Supabase really frees the space. Anything not yet in R2 is left alone.
 */
export async function clearBatch(after: string): Promise<BatchResult> {
  try {
    await requireOwner();
    if (!r2Configured()) return { ok: false, error: "Cloudflare R2 isn't set up yet." };
    const files = await supabaseFiles(after, 40);
    const safe: string[] = [];
    const failed: string[] = [];
    let bytes = 0;
    for (const f of files) {
      try {
        if ((await r2Size(f.name)) === f.size) {
          safe.push(f.name);
          bytes += f.size;
        } else failed.push(f.name);
      } catch {
        failed.push(f.name);
      }
    }
    if (safe.length) {
      const { error } = await supabaseAdmin().storage.from(IMAGE_BUCKET).remove(safe);
      if (error) return { ok: false, error: error.message };
    }
    // Removed names vanish from the list, so the next batch starts after the last one kept.
    const kept = files.filter((f) => !safe.includes(f.name));
    return { ok: true, last: kept.at(-1)?.name ?? after, done: files.length < 40, copied: safe.length, already: 0, bytes, failed };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
