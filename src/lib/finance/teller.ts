import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { request } from "node:https";

/**
 * Teller (teller.io) links ARRAE's Chase accounts read-only. The "development" environment
 * is real bank data, free, up to 100 linked logins. Every API call is made with ARRAE's
 * client certificate (mTLS) plus the access token Teller Connect hands back.
 *
 * Vercel settings:
 *   TELLER_APPLICATION_ID   app_… (Teller dashboard → Application)
 *   TELLER_CERTIFICATE      the whole certificate.pem, pasted
 *   TELLER_PRIVATE_KEY      the whole private_key.pem, pasted
 *   TELLER_ENVIRONMENT      optional: development (default) or production
 */

export const tellerEnvironment = () => (process.env.TELLER_ENVIRONMENT || "development").trim();
export const tellerApplicationId = () => (process.env.TELLER_APPLICATION_ID || "").trim();

/** Vercel sometimes keeps pasted PEMs with literal "\n": put real line breaks back. */
const pem = (v: string | undefined) => (v || "").replace(/\\n/g, "\n").trim();

export function tellerMissing(): string[] {
  const missing: string[] = [];
  if (!tellerApplicationId()) missing.push("TELLER_APPLICATION_ID");
  if (!pem(process.env.TELLER_CERTIFICATE)) missing.push("TELLER_CERTIFICATE");
  if (!pem(process.env.TELLER_PRIVATE_KEY)) missing.push("TELLER_PRIVATE_KEY");
  return missing;
}
export const tellerConfigured = () => tellerMissing().length === 0;

function key() {
  return createHash("sha256").update(`arrae-finance:${pem(process.env.TELLER_PRIVATE_KEY)}`).digest();
}

export function sealToken(token: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64")).join(".");
}

export function openToken(sealed: string): string {
  const [iv, tag, body] = sealed.split(".").map((p) => Buffer.from(p, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}

export class TellerError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

/** GET from api.teller.io with ARRAE's certificate and the enrollment's token. */
export function tellerGet<T>(path: string, token: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "api.teller.io",
        path,
        method: "GET",
        cert: pem(process.env.TELLER_CERTIFICATE),
        key: pem(process.env.TELLER_PRIVATE_KEY),
        headers: { Authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}`, Accept: "application/json" },
        timeout: 25_000,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => {
          if ((res.statusCode ?? 500) >= 400) {
            let code: string | undefined;
            let msg = text.slice(0, 300);
            try {
              const j = JSON.parse(text) as { error?: { code?: string; message?: string } };
              code = j.error?.code;
              msg = j.error?.message || msg;
            } catch {}
            const friendly = code?.startsWith("enrollment.disconnected")
              ? "Chase needs you to sign in again (the link was disconnected). Press Reconnect."
              : `Teller answered ${res.statusCode}: ${msg}`;
            return reject(new TellerError(friendly, res.statusCode ?? 500, code));
          }
          try {
            resolve(JSON.parse(text) as T);
          } catch {
            reject(new TellerError("Teller sent something unreadable.", 502));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new TellerError("Teller didn't answer in time. Try again in a minute.", 504)));
    req.on("error", (e) => reject(e instanceof TellerError ? e : new TellerError(`Couldn't reach Teller: ${e.message}`, 502)));
    req.end();
  });
}

export type TellerAccount = {
  id: string;
  enrollment_id: string;
  name: string;
  type: string; // depository · credit
  subtype: string; // checking · savings · credit_card …
  last_four: string;
  status: string;
  institution: { id: string; name: string };
};

export type TellerTxn = {
  id: string;
  account_id: string;
  amount: string;
  date: string;
  description: string;
  status: string;
  type: string;
  details?: { category?: string | null; counterparty?: { name?: string | null; type?: string | null } | null };
};

export type TellerBalance = { available: string | null; ledger: string | null };

/** Plain-English check of the Teller setup, for the "Check Teller setup" button. Never prints a secret. */
export async function tellerDiagnose(): Promise<{ ok: boolean; lines: { ok: boolean; text: string }[] }> {
  const { X509Certificate, createPrivateKey } = await import("node:crypto");
  const lines: { ok: boolean; text: string }[] = [];
  const add = (ok: boolean, text: string) => lines.push({ ok, text });

  const appId = tellerApplicationId();
  if (!appId) add(false, "TELLER_APPLICATION_ID is missing in Vercel.");
  else if (!/^app_[a-z0-9]+$/i.test(appId)) add(false, `TELLER_APPLICATION_ID doesn't look right (it should start with app_ and have no spaces or quotes). It starts with "${appId.slice(0, 4)}".`);
  else add(true, `Application ID looks right (${appId.slice(0, 8)}…).`);

  const env = tellerEnvironment();
  if (!["sandbox", "development", "production"].includes(env)) add(false, `TELLER_ENVIRONMENT is "${env}". It must be development (or remove it).`);
  else add(true, `Environment: ${env}.`);

  const certPem = pem(process.env.TELLER_CERTIFICATE);
  const keyPem = pem(process.env.TELLER_PRIVATE_KEY);
  let cert: InstanceType<typeof X509Certificate> | null = null;
  if (!certPem) add(false, "TELLER_CERTIFICATE is missing in Vercel.");
  else
    try {
      cert = new X509Certificate(certPem);
      const until = new Date(cert.validTo);
      if (until < new Date()) add(false, `The certificate expired on ${until.toDateString()}. Create a new one in Teller.`);
      else add(true, `Certificate reads fine (valid until ${until.toDateString()}).`);
    } catch {
      add(false, "TELLER_CERTIFICATE can't be read. Paste the whole certificate.pem, from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE-----.");
    }
  if (!keyPem) add(false, "TELLER_PRIVATE_KEY is missing in Vercel.");
  else
    try {
      const k = createPrivateKey(keyPem);
      if (cert && !cert.checkPrivateKey(k)) add(false, "The private key doesn't belong to this certificate. Use the two files from the same zip.");
      else add(true, "Private key reads fine and matches the certificate.");
    } catch {
      add(false, "TELLER_PRIVATE_KEY can't be read. Paste the whole private_key.pem, from -----BEGIN … to -----END … PRIVATE KEY-----.");
    }

  if (certPem && keyPem && lines.every((l) => l.ok)) {
    // A made-up token: if Teller accepts the certificate it answers 401 (bad token), which is what we want.
    try {
      await tellerGet("/accounts", "token_setupcheck");
      add(true, "Teller answered.");
    } catch (e) {
      const err = e as TellerError;
      if (err.status === 401) add(true, "Teller accepts ARRAE's certificate.");
      else add(false, `Teller refused the certificate: ${err.message}`);
    }
  }
  return { ok: lines.every((l) => l.ok), lines };
}
