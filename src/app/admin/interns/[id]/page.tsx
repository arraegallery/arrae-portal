import { redirect } from "next/navigation";
import { internAccess } from "@/lib/interns";
import { InternView, type Tab } from "../InternView";

export const metadata = { title: "Intern · ARRAE" };

export default async function InternPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; added?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { internship, role, email } = await internAccess(id);
  if (role === "intern") redirect(`/admin/internship${sp.tab ? `?tab=${sp.tab}` : ""}`);
  return <InternView i={internship} role={role} me={email} tab={(sp.tab as Tab) ?? (role === "manager" ? "board" : "overview")} base={`/admin/interns/${id}`} added={sp.added} />;
}
