import { NextResponse } from "next/server";
import { internRoleForRequest } from "@/lib/intern-api";
import { fileStore } from "@/lib/object-store";

export const dynamic = "force-dynamic";

/** The blank contract the intern's department gave them, as uploaded. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await internRoleForRequest(id);
  if (!a || a.role === "manager" || !a.internship.ownContractPath) return new NextResponse("Not found", { status: 404 });
  const { data } = await fileStore().createSignedUrl(a.internship.ownContractPath, 300);
  if (!data) return new NextResponse("That file isn't available right now", { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
