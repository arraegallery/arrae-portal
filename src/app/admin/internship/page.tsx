import { redirect } from "next/navigation";
import { myInternship } from "@/lib/interns";
import { requireTeam } from "@/lib/team";
import { InternView, type Tab } from "../interns/InternView";

export const metadata = { title: "My internship · ARRAE" };

export default async function MyInternshipPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { email, role } = await requireTeam();
  const i = await myInternship(email);
  if (!i) redirect(role === "owner" ? "/admin/interns" : "/admin");
  const sp = await searchParams;
  // New interns land on their details until the FIU contract is signed.
  const start: Tab = i.school === "fiu" && !i.studentSignedAt ? "overview" : "board";
  return <InternView i={i} role="intern" me={email} tab={(sp.tab as Tab) ?? start} base="/admin/internship" />;
}
