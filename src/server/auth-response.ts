import { MissingSecretError } from "./auth";
import { StorageUnavailableError } from "./store";

/** Turns an auth-route failure into a clear JSON response. */
export function authFailure(error: unknown) {
  if (error instanceof MissingSecretError) return Response.json({ error: "misconfigured", message: error.message }, { status: 503 });
  console.error("[auth] failed", error);
  const message = error instanceof StorageUnavailableError ? error.message : "We couldn't reach the database. Try again in a moment.";
  return Response.json({ error: "storage_unavailable", message }, { status: 503 });
}
