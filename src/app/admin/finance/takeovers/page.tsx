import { eq } from "drizzle-orm";
import { db, schema as s } from "@/db";
import { takeoverSummary } from "@/lib/finance/compute";
import { loadSales } from "@/lib/finance/data";
import { day, usd } from "@/lib/finance/format";
import { TakeoverTerms } from "./TakeoverTerms";

export default async function FinanceTakeoversPage() {
  const { rows, takeovers, artists } = await loadSales();
  const shows = (await db.select().from(s.shows).where(eq(s.shows.type, "Takeover"))).sort((a, b) => (b.opensOn ?? "").localeCompare(a.opensOn ?? ""));
  const terms = await db.select().from(s.finTakeoverTerms);
  const computed = new Map(rows.map((r) => [r.id, r.out]));

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted">
        A takeover artist pays ARRAE a flat fee and a deposit. Their sales are all theirs until the fee is earned back; after that ARRAE keeps the commission (usually 10%). A sale counts
        for the takeover when its work (or artist) is Selected for the show and it sold between the opening and two weeks after closing.
      </p>
      {shows.length === 0 && <p className="rounded-2xl bg-white p-5 text-sm text-muted ring-1 ring-line">No takeover shows yet.</p>}
      {shows.map((sh) => {
        const t = takeovers.find((x) => x.showId === sh.id)!;
        const term = terms.find((x) => x.showId === sh.id);
        const sum = takeoverSummary(t, rows, computed);
        const members = artists.filter((a) => t.artistIds.has(a.id));
        return (
          <section key={sh.id} className="space-y-3 rounded-2xl bg-white p-5 text-sm ring-1 ring-line">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 className="font-display text-2xl">{sh.name}</h2>
              <span className="text-muted">
                {sh.opensOn ? day(sh.opensOn) : "?"} – {sh.closesOn ? day(sh.closesOn) : "?"}
              </span>
            </div>
            {(!sh.opensOn || !sh.closesOn) && (
              <p className="rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">
                Add the opening and closing dates below. Until then, only sales of works Selected for this show count, not custom sales (like T-shirts or books) by its artists.
              </p>
            )}
            {!term && (
              <p className="rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">Enter the fee and deposit below. Until then its sales are counted as if the fee were $0.</p>
            )}
            <div className="grid gap-2 sm:grid-cols-4">
              <Stat label="Takeover sales" value={usd(sum.sales)} />
              <Stat label="Fee still to earn back" value={term ? usd(sum.feeLeft) : "Enter the fee"} />
              <Stat label="To the artists" value={usd(sum.toArtists)} />
              <Stat label="ARRAE commission" value={usd(sum.arrae)} />
            </div>
            <TakeoverTerms
              showId={sh.id}
              showName={sh.name}
              initial={term ? { fee: Number(term.fee), deposit: Number(term.deposit), commissionPct: Number(term.commissionPct), note: term.note ?? "" } : null}
              members={members.length ? members : artists}
              opensOn={sh.opensOn}
              closesOn={sh.closesOn}
            />
          </section>
        );
      })}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-paper p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-lg">{value}</p>
    </div>
  );
}
