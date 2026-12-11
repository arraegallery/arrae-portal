import { r2Configured } from "@/lib/object-store";
import { requireOwner } from "@/lib/team";
import { storageTotals } from "./actions";
import { StorageMover } from "./StorageMover";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const gb = (b: number) => `${(b / 1024 ** 3).toFixed(2)} GB`;

export default async function StoragePage() {
  await requireOwner();
  const totals = await storageTotals();
  const ready = r2Configured();
  return (
    <main className="mx-auto max-w-3xl px-4 pb-24">
      <section className="py-6">
        <h1 className="font-display text-4xl">File storage</h1>
        <p className="mt-2 text-sm text-muted">
          Supabase&apos;s free plan holds 1 GB of files. Going over it locks the whole portal, sign-in included. Pictures and papers can live in Cloudflare R2 instead (10 GB free).
        </p>
      </section>
      <div className="rounded-2xl bg-white p-5 ring-1 ring-line">
        <p className="text-sm">
          Still in Supabase: <strong>{totals.files.toLocaleString()} files, {gb(totals.bytes)}</strong>
          {totals.bytes > 0.9 * 1024 **3 ? " (over the free limit)" : " (fits the free plan)"}.
        </p>
        <p className="mt-1 text-sm">
          Cloudflare R2: <strong>{ready ? "connected. New uploads go there." : "not set up yet"}</strong>
        </p>
      </div>
      {ready ? (
        <StorageMover />
      ) : (
        <p className="mt-6 text-sm text-muted">Add R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET in Vercel, redeploy, then come back here.</p>
      )}
    </main>
  );
}
