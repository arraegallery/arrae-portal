import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema as s } from "@/db";
import { IMAGE_BUCKET } from "@/lib/images";
import { internRoleForRequest } from "@/lib/intern-api";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fileStore } from "@/lib/object-store";

export const dynamic = "force-dynamic";

/** Opens a file from an intern's board, for the owner, the intern and their manager. */
export async function GET(req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  const [f] = await db.select().from(s.internFiles).where(eq(s.internFiles.id, fileId));
  if (!f) return new NextResponse("Not found", { status: 404 });
  if (!(await internRoleForRequest(f.internshipId))) return new NextResponse("Not found", { status: 404 });
  if (f.url) return NextResponse.redirect(f.url);
  const download = new URL(req.url).searchParams.has("download") ? { download: f.fileName } : {};
  const { data } = await fileStore().createSignedUrl(f.storagePath!, 300, download);
  if (!data) return new NextResponse("That file isn't available right now", { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
