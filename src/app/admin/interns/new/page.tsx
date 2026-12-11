import Link from "next/link";
import { desc } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { galleryNow } from "@/lib/schedule";
import { requireOwner } from "@/lib/team";
import { teamForManager } from "../actions";
import { InternForm } from "../InternParts";

export const metadata = { title: "Add intern · ARRAE" };

export default async function NewInternPage() {
  await requireOwner();
  const [managers, earlier] = await Promise.all([teamForManager(), db.select().from(s.internships).orderBy(desc(s.internships.startDate))]);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-24">
      <section className="py-6">
        <Link href="/admin/interns" className="text-xs uppercase tracking-[0.2em] text-muted hover:underline">
          ← Interns
        </Link>
        <h1 className="font-display text-4xl">Add intern</h1>
        <p className="mt-1 text-sm text-muted">
          They join the team with limited access (artists, inbox, check-in, calendar and their own shifts, never the Sandbox or owner actions), plus their own internship page.
        </p>
      </section>
      <div className="rounded-lg bg-white p-5 ring-1 ring-line">
        <InternForm today={galleryNow().date} managers={managers} earlier={earlier.map((e) => ({ id: e.id, label: `${e.name} · ${e.semester}` }))} />
      </div>
    </main>
  );
}
