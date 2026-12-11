import { eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { signedInEmail } from "./artist-auth";
import { teamRoleFor } from "./team";
import type { InternRole, Internship } from "./interns";

const devBypass = () => process.env.NODE_ENV !== "production" && process.env.DEV_AUTH_BYPASS === "true";

/** For file routes: who is asking about this internship (null = not allowed). */
export async function internRoleForRequest(id: string): Promise<{ role: InternRole; internship: Internship } | null> {
  const [i] = await db.select().from(s.internships).where(eq(s.internships.id, id));
  if (!i) return null;
  const email = devBypass() ? process.env.DEV_TEAM_EMAIL || "dev@localhost" : await signedInEmail();
  if (!email) return null;
  const team = devBypass() && process.env.DEV_TEAM_ROLE !== "staff" ? "owner" : await teamRoleFor(email);
  if (!team) return null;
  if (team === "owner") return { role: "owner", internship: i };
  if (i.email === email) return { role: "intern", internship: i };
  if (i.managerEmail === email) return { role: "manager", internship: i };
  return null;
}

export const pdfResponse = (bytes: Uint8Array, name: string, inline = true) =>
  new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-")}"`,
      "Cache-Control": "private, no-store",
    },
  });
