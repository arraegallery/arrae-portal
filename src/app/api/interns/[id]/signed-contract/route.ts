import { NextResponse } from "next/server";
import { IMAGE_BUCKET } from "@/lib/images";
import { internRoleForRequest } from "@/lib/intern-api";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fileStore } from "@/lib/object-store";

export const dynamic = "force-dynamic";

/** The fully signed contract FIU sent back, as uploaded by the owner. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await internRoleForRequest(id);
  if (!a || a.role === "manager" || !a.internship.fiuSignedPath) return new NextResponse("Not found", { status: 404 });
  const { data } = await fileStore().createSignedUrl(a.internship.fiuSignedPath, 300);
  if (!data) return new NextResponse("That file isn't available right now", { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
