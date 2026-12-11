import Link from "next/link";
import { requireTeam } from "@/lib/team";
import { getNewSubmissionCount, getUnreadCount } from "@/lib/queries";
import { SearchBox } from "@/components/SearchBox";
import { ImageRefresher } from "@/components/ImageRefresher";
import { NavMenu, NavTop } from "@/components/NavMenu";
import { assistantFor } from "@/lib/schedule";
import { managesAnyIntern, myInternship } from "@/lib/interns";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { email, role } = await requireTeam();
  const owner = role === "owner";
  const unread = await getUnreadCount();
  const fresh = owner ? await getNewSubmissionCount(email) : 0;
  const onSchedule = !owner && !!(await assistantFor(email));
  const internship = owner ? null : await myInternship(email);
  const manager = !owner && (await managesAnyIntern(email));
  return (
    <div className="admin-shell min-h-screen">
      <ImageRefresher />
      <header className="relative top-0 z-30 px-3 pt-3 lg:sticky print:hidden">
        <div className="glass mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 rounded-[1.75rem] py-2 pl-5 pr-2">
          <Link href="/admin" aria-label="ARRAE home" className="shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/arrae-logo.png" alt="ARRAE" width={858} height={310} className="h-5 w-auto" />
          </Link>
          <nav className="flex flex-wrap items-center gap-0.5 rounded-full bg-ink/[0.04] p-1 text-sm lg:mx-auto">
            {owner ? (
              <>
                <NavTop href="/admin" badge={fresh} tone="red">
                  Home
                </NavTop>
                <NavTop href="/admin/s">Shows</NavTop>
                <NavMenu
                  label="Artists"
                  items={[
                    { href: "/admin/artists", label: "All artists" },
                    { href: "/admin/waitlist", label: "Waitlist" },
                    { href: "/admin/new", label: "New submissions", hint: "since you last looked", badge: fresh },
                  ]}
                />
                <NavMenu
                  label="Messages"
                  badge={unread}
                  items={[
                    { href: "/admin/inbox", label: "Inbox", badge: unread },
                    { href: "/admin/messages", label: "Email artists" },
                  ]}
                />
                <NavMenu
                  label="Gallery"
                  items={[
                    { href: "/admin/calendar", label: "Calendar", hint: "shows & events" },
                    { href: "/admin/schedule", label: "Team schedule", hint: "Gallery Assistant shifts" },
                    { href: "/admin/schedule/hours", label: "Hours report" },
                    { href: "/admin/interns", label: "Interns", hint: "boards, hours & FIU paperwork" },
                    { href: "/admin/logistics", label: "Check-in", hint: "drop-off & pick-up times" },
                  ]}
                />
                <NavMenu
                  label="Finance"
                  items={[
                    { href: "/admin/finance", label: "Artist payouts", hint: "who is owed, mark paid" },
                    { href: "/admin/finance/sales", label: "Sales", hint: "from Shopify" },
                    { href: "/admin/finance/bank", label: "Bank", hint: "sort deposits & debits" },
                    { href: "/admin/finance/summary", label: "Money in & out", hint: "by month & category" },
                    { href: "/admin/finance/takeovers", label: "Takeovers", hint: "fees, deposits, 10%" },
                    { href: "/admin/finance/year", label: "Year totals", hint: "W-9 check" },
                  ]}
                />
                <NavMenu
                  label="Settings"
                  items={[
                    { href: "/admin/applications", label: "Apply page", hint: "terms & reminders" },
                    { href: "/admin/agreements", label: "Agreements", hint: "template & signing" },
                    { href: "/admin/documents", label: "Documents" },
                    { href: "/admin/shopify", label: "Shopify" },
                    { href: "/admin/storage", label: "File storage", hint: "Supabase & Cloudflare" },
                    { href: "/admin/team", label: "Team", divider: true },
                  ]}
                />
              </>
            ) : (
              <>
                {internship && <NavTop href="/admin/internship">My internship</NavTop>}
                {manager && <NavTop href="/admin/interns">Interns</NavTop>}
                <NavTop href="/admin/artists">Artists</NavTop>
                <NavTop href="/admin/inbox" badge={unread}>
                  Inbox
                </NavTop>
                <NavTop href="/admin/logistics">Logistics</NavTop>
                <NavTop href="/admin/calendar">Calendar</NavTop>
                {onSchedule && <NavTop href="/schedule">My shifts</NavTop>}
              </>
            )}
          </nav>
          <SearchBox />
          <Link
            href="/admin/account"
            className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-xs text-muted transition hover:bg-white hover:text-ink"
            title={`${email}${owner ? "" : " · team"}: password and sign out`}
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-ink text-[11px] font-medium uppercase text-white">{email.slice(0, 2)}</span>
            <span className="hidden xl:inline">{owner ? "My account" : "Team"}</span>
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}
