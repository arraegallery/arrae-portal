import { redirect } from "next/navigation";
import { requireTeam } from "@/lib/team";
import { myInternship } from "@/lib/interns";
import { MODULES, getDashboardData, getLayout } from "@/lib/dashboard";
import { getFinanceCards } from "@/lib/finance/dashboard";
import { Dashboard } from "./Dashboard";
import { HomeTop } from "./HomeTop";
import { ShowsNow } from "./ShowsNow";

export const metadata = { title: "Home · ARRAE" };

export default async function AdminHome() {
  const me = await requireTeam();
  if (me.role !== "owner") redirect((await myInternship(me.email)) ? "/admin/internship" : "/admin/inbox");
  const [layout, data] = await Promise.all([getLayout(me.email), getDashboardData(me.email)]);
  // Finance cards are owner-only like the Finance page (this page already sends everyone else away).
  const finance = await getFinanceCards(layout, data.today);
  const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/New_York" }));
  const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return (
    <Dashboard
      hello={hello}
      layout={layout}
      data={data}
      finance={finance}
      modules={MODULES.map((m) => ({ id: m.id, label: m.label, href: m.href }))}
      top={
        <>
          <HomeTop email={me.email} />
          <ShowsNow title="Shows in motion" />
        </>
      }
    />
  );
}
