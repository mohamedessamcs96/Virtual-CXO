/**
 * Minimal signed-cookie session. Placeholder until Clerk/Auth0 is wired in (spec §14: "do not
 * build auth"). Uses Web Crypto so it runs in route handlers and in the proxy.
 */
export type Session = { email: string; name: string; role: "owner" | "executive" | "analyst" | "read_only"; exp: number };

const COOKIE = "vcxo_session";
export const SESSION_COOKIE = COOKIE;

function secret() {
  return process.env.AUTH_SECRET ?? "dev-only-secret-change-me-in-production";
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
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Session;
    return s.exp > Date.now() ? s : null;
  } catch {
    return null;
  }
}
