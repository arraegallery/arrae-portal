import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * SimpleFIN Bridge (beta-bridge.simplefin.org, $15/year) links ARRAE's bank read-only.
 * Anai connects Chase inside SimpleFIN, clicks "New connection" there, and pastes the
 * Setup Token into the portal once. The portal claims it for an Access URL
 * (https://user:pass@host/simplefin), kept encrypted, and reads /accounts with it.
 * No Vercel settings are needed. Bridge data refreshes about once a day.
 * Protocol: https://www.simplefin.org/protocol.html
 */

const secret = () => process.env.FINANCE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const key = () => createHash("sha256").update(`arrae-simplefin:${secret()}`).digest();

export function seal(text: string): string {
  if (!secret()) throw new Error("The portal has no secret to protect the bank link with (SUPABASE_SERVICE_ROLE_KEY is missing).");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return ["sf1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

export function unseal(sealed: string): string {
  const [, iv, tag, body] = sealed.split(".");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}

export const isSimplefinSealed = (v: string | null | undefined) => !!v && v.startsWith("sf1.");

/** Setup Token (base64 of a claim URL) → Access URL. A token works once. */
export async function claimSetupToken(token: string): Promise<string> {
  let claimUrl: string;
  try {
    claimUrl = Buffer.from(token.trim(), "base64").toString("utf8").trim();
  } catch {
    throw new Error("That doesn't look like a SimpleFIN Setup Token. Copy the whole token from SimpleFIN.");
  }
  if (!/^https:\/\/[^\s]+$/.test(claimUrl)) throw new Error("That doesn't look like a SimpleFIN Setup Token. Copy the whole token from SimpleFIN (a long line of letters and numbers).");
  const res = await fetch(claimUrl, { method: "POST", headers: { "Content-Length": "0" } });
  if (res.status === 403)
    throw new Error("SimpleFIN refused this token. It may have been used already. In SimpleFIN, disable that connection (in case someone else used it) and create a new Setup Token.");
  if (!res.ok) throw new Error(`SimpleFIN answered ${res.status}. Try again in a minute.`);
  const access = (await res.text()).trim();
  if (!/^https:\/\/[^:\s]+:[^@\s]+@/.test(access)) throw new Error("SimpleFIN sent back something unexpected. Create a new Setup Token and try again.");
  return access;
}

export type SfTxn = { id: string; posted: number; amount: string; description: string; payee?: string; memo?: string; pending?: boolean; transacted_at?: number };
export type SfAccount = {
  id: string;
  name: string;
  conn_id?: string;
  currency: string;
  balance: string;
  "available-balance"?: string;
  "balance-date": number;
  transactions?: SfTxn[];
  org?: { name?: string; domain?: string };
};
export type SfAccountSet = {
  errlist?: { code: string; msg: string; conn_id?: string; account_id?: string }[];
  errors?: string[];
  connections?: { conn_id: string; name?: string; org_name?: string }[];
  accounts: SfAccount[];
};

/** Reads accounts and transactions from `days` ago until `untilDays` ago (Bridge prefers windows of 45 days or less). */
export async function fetchAccounts(accessUrl: string, days: number, untilDays = 0): Promise<SfAccountSet> {
  const u = new URL(accessUrl.replace(/\/+$/, "") + "/accounts");
  const auth = Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString("base64");
  u.username = "";
  u.password = "";
  const now = Math.floor(Date.now() / 1000);
  u.searchParams.set("version", "2");
  // Without this, Bridge leaves out everything Chase hasn't posted yet (the last few days).
  u.searchParams.set("pending", "1");
  u.searchParams.set("start-date", String(now - Math.min(days, 89) * 86_400));
  if (untilDays > 0) u.searchParams.set("end-date", String(now - untilDays * 86_400));
  const res = await fetch(u, { headers: { Authorization: `Basic ${auth}`, Accept: "application/json" } });
  if (res.status === 403) throw new Error("SimpleFIN no longer accepts this link (it was disconnected or revoked). Connect again with a new Setup Token.");
  if (res.status === 402) throw new Error("SimpleFIN says the subscription needs paying. Check your SimpleFIN account.");
  if (!res.ok) throw new Error(`SimpleFIN answered ${res.status}. Try again later.`);
  return (await res.json()) as SfAccountSet;
}

/** SimpleFIN's own problems (bank needs a re-login, etc.), cleaned for display. */
export function sfProblems(set: SfAccountSet): string[] {
  const clean = (t: string) => t.replace(/<[^>]*>/g, "").slice(0, 300);
  // gen.api notes are for developers (date range advice and such), not for Anai.
  const list = (set.errlist ?? []).filter((e) => !e.code.startsWith("gen.api")).map((e) => clean(e.msg || e.code));
  return set.errlist ? list : (set.errors ?? []).map(clean);
}
