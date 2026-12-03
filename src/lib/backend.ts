import "server-only";
import { cookies } from "next/headers";
import { BACKEND_URL } from "./backend-url";

/** The session cookie the Django backend issues (HttpOnly, signed with AUTH_SECRET). */
export const SESSION_COOKIE = "mashura_session";

export type Me = {
  email: string;
  name: string | null;
  role: string;
  staff: boolean;
  company: { status: "draft" | "confirmed"; name: string } | null;
};

/** Server-side call to the Django backend, forwarding the visitor's cookies. */
async function backendGet<T>(path: string): Promise<T | null> {
  // Forward the raw values: RequestCookies.toString() URL-encodes them, which breaks the signed token.
  const cookie = (await cookies()).getAll().map((c) => `${c.name}=${c.value}`).join("; ");
  try {
    const res = await fetch(`${BACKEND_URL}/api${path}`, { headers: { cookie }, cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** The signed-in user and their company, or null when signed out (or the backend is unreachable). */
export const getMe = () => backendGet<Me>("/auth/me");

export type BackendStatus = {
  backend: string;
  llm: "live" | "scripted";
  model: string | null;
  provider?: "gemini" | "local";
  scripted_reason: string | null;
  solver: string;
  draws: number;
  seed: number;
  storage: string;
};

export const getStatus = () => backendGet<BackendStatus>("/v1/status");
