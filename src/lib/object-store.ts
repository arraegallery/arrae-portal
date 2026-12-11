import { AwsClient } from "aws4fetch";
import { IMAGE_BUCKET } from "./images";
import { supabaseAdmin } from "./supabase/server";

/**
 * Where uploaded files live (artwork photos, headshots, CVs, agreements, intern papers).
 *
 * Supabase's free plan only holds 1 GB of files, and going over it locks the whole project
 * (sign-in included). So files can live in Cloudflare R2 instead (10 GB free, no download fees).
 * When the four R2_* settings are present in Vercel:
 *  - every new upload goes to R2,
 *  - every read tries R2 first and falls back to Supabase, so nothing breaks while the old
 *    files are being copied over (see /admin/storage),
 *  - removing a file removes it from both.
 * Without them, everything stays on Supabase exactly as before.
 *
 * Calls answer in Supabase's own { data, error } shape so the callers barely change.
 */

type Err = { message: string } | null;

export function r2Configured() {
  return !!(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET);
}

let client: AwsClient | null = null;
function r2() {
  client ??= new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    service: "s3",
    region: "auto",
  });
  return client;
}

function r2Url(path: string) {
  const key = path.split("/").map(encodeURIComponent).join("/");
  return `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${process.env.R2_BUCKET}/${key}`;
}

async function r2Fetch(path: string, init: RequestInit = {}) {
  return r2().fetch(r2Url(path), { ...init, signal: AbortSignal.timeout(30_000) });
}

/** A presigned R2 link (GET or PUT) good for `seconds`. */
async function r2Presign(path: string, method: "GET" | "PUT", seconds: number, extra: Record<string, string> = {}) {
  const url = new URL(r2Url(path));
  url.searchParams.set("X-Amz-Expires", String(Math.max(1, Math.min(seconds, 7 * 24 * 3600))));
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  const signed = await r2().sign(url.toString(), { method, aws: { signQuery: true } });
  return signed.url;
}

/** Is this file in R2? Answers its size, or null when it isn't there. */
export async function r2Size(path: string): Promise<number | null> {
  if (!r2Configured()) return null;
  const res = await r2Fetch(path, { method: "HEAD" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`R2 answered ${res.status} for ${path}`);
  return Number(res.headers.get("content-length") ?? 0);
}

/** The file straight from R2, or null when it isn't there (or R2 isn't set up). */
export async function r2Get(path: string): Promise<Response | null> {
  if (!r2Configured()) return null;
  try {
    const res = await r2Fetch(path);
    if (res.ok) return res;
    if (res.status !== 404) console.error(`R2 get ${path}: ${res.status}`);
  } catch (e) {
    console.error(`R2 get ${path} failed:`, e instanceof Error ? e.message : e);
  }
  return null;
}

/** Puts bytes into R2 (used for new uploads and by the copy page). */
export async function r2Put(path: string, body: Blob | ArrayBuffer | Uint8Array, contentType: string) {
  const res = await r2Fetch(path, { method: "PUT", body: body as BodyInit, headers: { "Content-Type": contentType } });
  if (!res.ok) throw new Error(`R2 refused ${path}: ${res.status} ${await res.text().catch(() => "")}`.trim());
}

/** Starts with this marker, the upload "token" is really an R2 link the browser PUTs to. */
export const R2_TOKEN_PREFIX = "r2:";

export function fileStore() {
  const sb = () => supabaseAdmin().storage.from(IMAGE_BUCKET);
  const onR2 = r2Configured();

  return {
    /** A one-time slot the browser uploads into (see uploadToSlot in upload-slot.ts). */
    async createSignedUploadUrl(path: string): Promise<{ data: { path: string; token: string }; error: null } | { data: null; error: { message: string } }> {
      if (!onR2) {
        const r = await sb().createSignedUploadUrl(path);
        return r.error ? { data: null, error: { message: r.error.message } } : { data: { path: r.data.path, token: r.data.token }, error: null };
      }
      try {
        return { data: { path, token: R2_TOKEN_PREFIX + (await r2Presign(path, "PUT", 2 * 3600)) }, error: null };
      } catch (e) {
        return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
      }
    },

    async upload(path: string, body: Blob | ArrayBuffer | Uint8Array, opts: { contentType: string; upsert?: boolean }): Promise<{ error: Err }> {
      if (!onR2) {
        const r = await sb().upload(path, body, opts);
        return { error: r.error ? { message: r.error.message } : null };
      }
      try {
        await r2Put(path, body, opts.contentType);
        return { error: null };
      } catch (e) {
        return { error: { message: e instanceof Error ? e.message : String(e) } };
      }
    },

    async download(path: string): Promise<{ data: Blob | null; error: Err }> {
      if (onR2) {
        try {
          const res = await r2Fetch(path);
          if (res.ok) return { data: await res.blob(), error: null };
          if (res.status !== 404) console.error(`R2 download ${path}: ${res.status}`);
        } catch (e) {
          console.error(`R2 download ${path} failed:`, e instanceof Error ? e.message : e);
        }
      }
      const r = await sb().download(path);
      return { data: r.data ?? null, error: r.error ? { message: r.error.message } : null };
    },

    /** A short-lived link to the file. `download` names the file for a "save as". */
    async createSignedUrl(path: string, seconds: number, opts?: { download?: string | boolean }): Promise<{ data: { signedUrl: string } | null; error: Err }> {
      if (onR2) {
        try {
          if ((await r2Size(path)) !== null) {
            const name = typeof opts?.download === "string" ? opts.download : path.split("/").pop() ?? "file";
            const extra: Record<string, string> = opts?.download ? { "response-content-disposition": `attachment; filename="${name.replace(/"/g, "")}"` } : {};
            return { data: { signedUrl: await r2Presign(path, "GET", seconds, extra) }, error: null };
          }
        } catch (e) {
          console.error(`R2 link ${path} failed:`, e instanceof Error ? e.message : e);
        }
      }
      const r = await sb().createSignedUrl(path, seconds, opts?.download ? { download: opts.download } : undefined);
      return { data: r.data ? { signedUrl: r.data.signedUrl } : null, error: r.error ? { message: r.error.message } : null };
    },

    async remove(paths: string[]): Promise<{ error: Err }> {
      if (!paths.length) return { error: null };
      if (onR2) await Promise.all(paths.map((p) => r2Fetch(p, { method: "DELETE" }).catch(() => undefined)));
      const r = await sb().remove(paths);
      return { error: r.error ? { message: r.error.message } : null };
    },
  };
}
