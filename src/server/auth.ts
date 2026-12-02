/**
 * Signed-cookie session (HMAC-SHA256). Accounts and password checks live in the sign-in and
 * sign-up routes; this file only issues and verifies the cookie. Uses Web Crypto so it runs in
 * route handlers and in the proxy.
 */
export type Session = { email: string; name: string; role: "owner" | "executive" | "analyst" | "read_only"; exp: number };

// v2: issued only after a password check. Older passwordless cookies are no longer accepted.
const COOKIE = "vcxo_session_v2";
export const SESSION_COOKIE = COOKIE;

export class MissingSecretError extends Error {
  constructor() {
    super("The server is missing AUTH_SECRET, so it can't sign people in. Add it in the hosting settings.");
  }
}

/** No built-in fallback in production: without AUTH_SECRET nobody can sign in. */
function secret() {
  const s = process.env.AUTH_SECRET?.trim();
  if (s) return s;
  if (process.env.NODE_ENV !== "production") return "local-development-only-secret";
  throw new MissingSecretError();
}

export const hasAuthSecret = () => Boolean(process.env.AUTH_SECRET?.trim());

export function sessionCookie(token: string, maxAgeDays = 7) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeDays * 86400}${secure}`;
}

const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function key() {
  return crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function createSessionToken(s: Omit<Session, "exp">, days = 7) {
  const payload: Session = { ...s, exp: Date.now() + days * 86_400_000 };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = b64url(await crypto.subtle.sign("HMAC", await key(), enc.encode(body)));
  return `${body}.${sig}`;
}

export async function readSession(token: string | undefined | null): Promise<Session | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  if (process.env.NODE_ENV === "production" && !hasAuthSecret()) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Session;
    return s.exp > Date.now() ? s : null;
  } catch {
    return null;
  }
}

/**
 * Staff (the Mashura team) see internal screens such as demo requests. Customers never do.
 * Set STAFF_EMAILS (comma-separated addresses) or STAFF_DOMAINS (comma-separated domains).
 */
export function isStaff(email: string | undefined | null) {
  if (!email) return false;
  const e = email.toLowerCase();
  const emails = (process.env.STAFF_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const domains = (process.env.STAFF_DOMAINS ?? "").split(",").map((s) => s.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
  return emails.includes(e) || domains.some((d) => e.endsWith(`@${d}`));
}
