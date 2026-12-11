import { NextResponse } from "next/server";
import { packetPdf } from "@/lib/intern-pdf";
import { internRoleForRequest, pdfResponse } from "@/lib/intern-api";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The end-of-semester packet. The intern's copy leaves out the supervisor evaluation. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await internRoleForRequest(id);
  if (!a || a.role === "manager") return new NextResponse("Not found", { status: 404 });
  const bytes = await packetPdf(a.internship, a.role === "owner" ? "owner" : "intern");
  return pdfResponse(bytes, `Internship packet - ${a.internship.name} - ${a.internship.semester}.pdf`);
}
