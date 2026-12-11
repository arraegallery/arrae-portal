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
    <div className="min-h-screen">
      <ImageRefresher />
      <header className="sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/admin" aria-label="ARRAE home" className="shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/arrae-logo.png" alt="ARRAE" width={858} height={310} className="h-6 w-auto" />
          </Link>
          <nav className="flex flex-wrap items-center gap-1 text-sm">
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
                  label="Settings"
                  items={[
                    { href: "/admin/applications", label: "Apply page", hint: "terms & reminders" },
                    { href: "/admin/agreements", label: "Agreements", hint: "template & signing" },
                    { href: "/admin/documents", label: "Documents" },
                    { href: "/admin/shopify", label: "Shopify" },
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
          <Link href="/admin/account" className="text-xs text-muted hover:text-ink hover:underline" title="My account: password and sign out">
            {email}
            {!owner && " · team"}
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}
