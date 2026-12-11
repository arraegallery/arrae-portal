import { NextResponse } from "next/server";
import { contractPdf } from "@/lib/intern-pdf";
import { internRoleForRequest, pdfResponse } from "@/lib/intern-api";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** FIU's contract, filled in. Owners get page 2 with the evaluation; the intern gets it blank. Managers get nothing. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await internRoleForRequest(id);
  if (!a || a.role === "manager") return new NextResponse("Not found", { status: 404 });
  if (a.internship.school !== "fiu") return new NextResponse("This intern has no FIU contract", { status: 404 });
  const bytes = await contractPdf(a.internship, a.role === "owner" ? "owner" : "intern");
  return pdfResponse(bytes, `FIU internship contract - ${a.internship.name}.pdf`);
}
