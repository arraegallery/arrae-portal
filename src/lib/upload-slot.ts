import { createClient } from "@supabase/supabase-js";

/** Same marker as R2_TOKEN_PREFIX in object-store.ts (kept here so this file stays browser-safe). */
const R2 = "r2:";

/**
 * Uploads a file into a slot the server prepared (fileStore().createSignedUploadUrl).
 * The slot is either a Supabase signed upload or, once files live in Cloudflare R2,
 * a presigned R2 link the browser sends the file to directly.
 */
export async function uploadToSlot(path: string, token: string, body: Blob, contentType: string): Promise<{ error: { message: string } | null }> {
  if (token.startsWith(R2)) {
    try {
      const res = await fetch(token.slice(R2.length), { method: "PUT", body, headers: { "Content-Type": contentType } });
      return { error: res.ok ? null : { message: `Upload refused (${res.status})` } };
    } catch (e) {
      return { error: { message: e instanceof Error ? e.message : "Upload failed" } };
    }
  }
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  const r = await supabase.storage.from("artworks").uploadToSignedUrl(path, token, body, { contentType });
  return { error: r.error ? { message: r.error.message } : null };
}
