/**
 * Durable storage for companies, board sessions, the ledger and demo bookings.
 *
 * Backends:
 *  - Upstash Redis when UPSTASH_REDIS_REST_URL/TOKEN (or Vercel's KV_REST_API_URL/TOKEN) are set.
 *    Required on Vercel and any serverless host: the filesystem there is read-only and requests
 *    land on different instances.
 *  - JSON files under .data/ for local development.
 * Each session stores its events, program object, seed and package so it can be replayed (§15.4).
 */
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import type { BoardSession, DecisionPackage, LedgerEntry, MonthClose, SessionEvent, StandingPlan, TrackedAction } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import { LEDGER } from "@/lib/mock/data";

/** Storage key for a tenant (the signed-in email in this version). */
export const tenantKey = (tenant: string) => createHash("sha256").update(tenant.toLowerCase()).digest("hex").slice(0, 24);

/** Redis connection from env. Accepts Upstash's and Vercel KV's names, or any custom prefix: <PREFIX>_REST_API_URL / _REST_URL with a matching token. */
function redisEnv(): { url: string; token: string; via: string } | null {
  const env = process.env;
  const known: [string, string][] = [
    ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
    ["KV_REST_API_URL", "KV_REST_API_TOKEN"],
  ];
  for (const [u, t] of known) if (env[u] && env[t]) return { url: env[u]!, token: env[t]!, via: u };
  for (const key of Object.keys(env)) {
    const m = key.match(/^(.*)_REST_(?:API_)?URL$/);
    if (!m || !env[key]) continue;
    const token = env[`${m[1]}_REST_API_TOKEN`] ?? env[`${m[1]}_REST_TOKEN`];
    if (token) return { url: env[key]!, token, via: key };
  }
  return null;
}

/** Names only (never values) of Redis-related variables this deployment can see, for diagnostics. */
export const redisEnvNames = () => Object.keys(process.env).filter((k) => /REDIS|KV_|UPSTASH|_REST_(API_)?(URL|TOKEN)/i.test(k)).sort();

export class StorageUnavailableError extends Error {
  constructor() {
    const seen = redisEnvNames();
    super(
      "This deployment can't find its database. In Vercel: Storage → your Upstash database → Projects → connect this project, make sure the variables are enabled for this environment (Production), then redeploy. " +
        (seen.length ? `Redis-related variables this deployment sees: ${seen.join(", ")}.` : "It sees no Redis-related variables at all, so the database is not connected to this deployment yet."),
    );
  }
}

// ---- backends ------------------------------------------------------------------

interface Backend {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Set only if absent; returns true if this caller took the key. */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
  release(key: string): Promise<void>;
}

function redisBackend(): Backend | null {
  const conn = redisEnv();
  if (!conn) return null;
  const r = new Redis({ url: conn.url, token: conn.token });
  const ns = (k: string) => `mashura:${k}`;
  return {
    get: async <T,>(key: string) => ((await r.get<T>(ns(key))) ?? null),
    set: async (key, value) => {
      await r.set(ns(key), value);
    },
    claim: async (key, ttl) => (await r.set(ns(key), "1", { nx: true, ex: ttl })) === "OK",
    release: async (key) => {
      await r.del(ns(key));
    },
  };
}

function fileBackend(): Backend {
  const DIR = path.join(process.cwd(), ".data");
  const file = (key: string) => path.join(DIR, `${key.replace(/:/g, "/")}.json`);
  const locks = new Set<string>();
  return {
    async get<T>(key: string) {
      try {
        return JSON.parse(await fs.readFile(file(key), "utf8")) as T;
      } catch {
        return null;
      }
    },
    async set(key, value) {
      const f = file(key);
      try {
        await fs.mkdir(path.dirname(f), { recursive: true });
        await fs.writeFile(`${f}.tmp`, JSON.stringify(value));
        await fs.rename(`${f}.tmp`, f);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EROFS" || code === "EACCES" || code === "ENOENT") throw new StorageUnavailableError();
        throw e;
      }
    },
    async claim(key) {
      if (locks.has(key)) return false;
      locks.add(key);
      return true;
    },
    async release(key) {
      locks.delete(key);
    },
  };
}

type Mem = { backend?: Backend; local: Map<string, SessionRecord>; bus: EventEmitter; running: Set<string> };
const g = globalThis as unknown as { __mashuraStore?: Mem };
const mem: Mem = g.__mashuraStore ?? (g.__mashuraStore = { local: new Map(), bus: new EventEmitter(), running: new Set() });
mem.bus.setMaxListeners(200);

function db(): Backend {
  if (!mem.backend) {
    const redis = redisBackend();
    if (redis) mem.backend = redis;
    else if (process.env.VERCEL) throw new StorageUnavailableError();
    else mem.backend = fileBackend();
  }
  return mem.backend;
}

export const storageMode = () => (redisEnv() ? "redis" : process.env.VERCEL ? "missing" : "files");

// ---- sessions --------------------------------------------------------------------

export type SessionRecord = {
  tenant: string;
  session: BoardSession;
  events: SessionEvent[];
  package?: DecisionPackage;
  /** Inputs needed to re-run quantification (assumption edits) */
  quant_inputs?: Record<string, unknown>;
  overrides: Record<string, number>;
};

const sKey = (id: string) => `sessions:${id}`;
const idxKey = (tenant: string) => `session-index:${tenantKey(tenant)}`;

export const sessions = {
  async list(tenant: string) {
    const ids = (await db().get<string[]>(idxKey(tenant))) ?? [];
    const recs = await Promise.all(ids.slice(0, 30).map((id) => sessions.get(id, tenant)));
    return recs.filter((r): r is SessionRecord => !!r).map((r) => r.session).sort((a, b) => b.created_at.localeCompare(a.created_at));
  },
  /** Pass the tenant to enforce isolation; omit only for internal server use. */
  async get(id: string, tenant?: string) {
    // A session running in this instance is fresher in memory than in storage.
    const rec = mem.running.has(id) ? (mem.local.get(id) ?? null) : await db().get<SessionRecord>(sKey(id));
    return rec && (tenant === undefined || rec.tenant === tenant) ? rec : null;
  },
  async create(tenant: string, session: BoardSession) {
    const rec: SessionRecord = { tenant, session, events: [], overrides: {} };
    await db().set(sKey(session.id), rec);
    const ids = (await db().get<string[]>(idxKey(tenant))) ?? [];
    await db().set(idxKey(tenant), [session.id, ...ids].slice(0, 100));
    return rec;
  },
  async save(rec: SessionRecord) {
    mem.local.set(rec.session.id, rec);
    await db().set(sKey(rec.session.id), rec);
  },
  /** Append an event: broadcast in this instance and persist so other instances can replay it. */
  emit(id: string, event: SessionEvent) {
    const rec = mem.local.get(id);
    if (rec) {
      rec.events.push(event);
      void db().set(sKey(id), rec).catch(() => {});
    }
    mem.bus.emit(`s:${id}`, event);
  },
  subscribe(id: string, fn: (e: SessionEvent) => void) {
    mem.bus.on(`s:${id}`, fn);
    return () => mem.bus.off(`s:${id}`, fn);
  },
  /** Cross-instance lock so exactly one instance runs a session. */
  claim: (id: string) => db().claim(`lock:${id}`, 900),
  release: (id: string) => db().release(`lock:${id}`),
  isRunning: (id: string) => mem.running.has(id),
  markRunning(id: string, on: boolean, rec?: SessionRecord) {
    if (on) {
      mem.running.add(id);
      if (rec) mem.local.set(id, rec);
    } else {
      mem.running.delete(id);
      mem.local.delete(id);
    }
  },
};

// ---- ledger --------------------------------------------------------------------
const lKey = (tenant: string) => `ledger:${tenantKey(tenant)}`;
export const ledger = {
  async list(tenant: string): Promise<LedgerEntry[]> {
    return (await db().get<LedgerEntry[]>(lKey(tenant))) ?? [];
  },
  async add(tenant: string, entry: LedgerEntry) {
    const all = await ledger.list(tenant);
    await db().set(lKey(tenant), [entry, ...all.filter((e) => e.id !== entry.id)]);
    return entry;
  },
  async update(tenant: string, id: string, patch: Partial<LedgerEntry>) {
    const all = await ledger.list(tenant);
    const e = all.find((x) => x.id === id);
    if (!e) return null;
    Object.assign(e, patch);
    await db().set(lKey(tenant), all);
    return e;
  },
  /** The sample company starts with a history of committed decisions. */
  async seedSample(tenant: string) {
    if ((await ledger.list(tenant)).length) return;
    await db().set(lKey(tenant), LEDGER);
  },
};

// ---- audit log: append-only record of decisions, overrides, edits and exports ---------------------
export type AuditEvent = { at: string; actor: string; action: string; detail?: string };
const auKey = (tenant: string) => `audit:${tenantKey(tenant)}`;
export const audit = {
  async list(tenant: string): Promise<AuditEvent[]> {
    return (await db().get<AuditEvent[]>(auKey(tenant))) ?? [];
  },
  async log(tenant: string, action: string, detail?: string) {
    try {
      const all = await audit.list(tenant);
      await db().set(auKey(tenant), [{ at: new Date().toISOString(), actor: tenant, action, detail }, ...all].slice(0, 500));
    } catch {
      /* an audit failure must never block the user's action */
    }
  },
};

// ---- tracked actions (what the board's decisions turn into) -----------------------------
const aKey = (tenant: string) => `actions:${tenantKey(tenant)}`;
export const actions = {
  async list(tenant: string): Promise<TrackedAction[]> {
    return (await db().get<TrackedAction[]>(aKey(tenant))) ?? [];
  },
  async addMany(tenant: string, items: TrackedAction[]) {
    const all = await actions.list(tenant);
    const ids = new Set(items.map((i) => i.id));
    await db().set(aKey(tenant), [...items, ...all.filter((a) => !ids.has(a.id))]);
  },
  async update(tenant: string, id: string, patch: Partial<Pick<TrackedAction, "status" | "owner" | "due" | "assignee">>) {
    const all = await actions.list(tenant);
    const a = all.find((x) => x.id === id);
    if (!a) return null;
    Object.assign(a, patch, { updated_at: new Date().toISOString() });
    await db().set(aKey(tenant), all);
    return a;
  },
  async setMany(tenant: string, ids: string[], status: TrackedAction["status"]) {
    const all = await actions.list(tenant);
    const now = new Date().toISOString();
    for (const a of all) if (ids.includes(a.id)) Object.assign(a, { status, updated_at: now });
    await db().set(aKey(tenant), all);
  },
};

// ---- monthly closes ---------------------------------------------------------------
const clKey = (tenant: string) => `closes:${tenantKey(tenant)}`;
export const closes = {
  async list(tenant: string): Promise<MonthClose[]> {
    return (await db().get<MonthClose[]>(clKey(tenant))) ?? [];
  },
  async save(tenant: string, c: MonthClose) {
    const all = await closes.list(tenant);
    await db().set(clKey(tenant), [c, ...all.filter((x) => x.period !== c.period)].sort((a, b) => b.period.localeCompare(a.period)).slice(0, 36));
    return c;
  },
};

// ---- dismissed recommendations ----------------------------------------------------------
export type Dismissal = { key: string; title: string; reason: string; at: string };
const dKey = (tenant: string) => `dismissed:${tenantKey(tenant)}`;
export const dismissals = {
  async list(tenant: string): Promise<Dismissal[]> {
    return (await db().get<Dismissal[]>(dKey(tenant))) ?? [];
  },
  async add(tenant: string, d: Dismissal) {
    const all = await dismissals.list(tenant);
    await db().set(dKey(tenant), [d, ...all.filter((x) => x.key !== d.key)].slice(0, 100));
  },
};

// ---- standing plan -----------------------------------------------------------------
const pKey = (tenant: string) => `plan:${tenantKey(tenant)}`;
export const plans = {
  get: (tenant: string) => db().get<StandingPlan>(pKey(tenant)),
  async save(tenant: string, plan: StandingPlan) {
    const next = { ...plan, updated_at: new Date().toISOString() };
    await db().set(pKey(tenant), next);
    return next;
  },
};

// ---- company state -------------------------------------------------------------
const cKey = (tenant: string) => `companies:${tenantKey(tenant)}`;
export const companies = {
  async get(tenant: string): Promise<CompanyState | null> {
    return db().get<CompanyState>(cKey(tenant));
  },
  async save(state: CompanyState) {
    const next = { ...state, updated_at: new Date().toISOString() };
    await db().set(cKey(state.tenant), next);
    return next;
  },
};

// ---- demo bookings -----------------------------------------------------------
export type Booking = {
  id: string;
  slot_utc: string;
  duration_min: number;
  name: string;
  email: string;
  company: string;
  role: string;
  company_size: string;
  revenue_band?: string;
  decision?: string;
  timezone: string;
  created_at: string;
  status: "confirmed" | "cancelled";
};

export const bookings = {
  async list(): Promise<Booking[]> {
    return (await db().get<Booking[]>("bookings")) ?? [];
  },
  async add(b: Booking) {
    // Slot lock prevents two people taking the same time from different instances.
    if (!(await db().claim(`slot:${b.slot_utc}`, 60 * 60 * 24 * 30))) return null;
    const all = await bookings.list();
    if (all.some((x) => x.slot_utc === b.slot_utc && x.status === "confirmed")) return null;
    await db().set("bookings", [...all, b]);
    return b;
  },
  async cancel(id: string) {
    const all = await bookings.list();
    const b = all.find((x) => x.id === id);
    if (!b) return null;
    b.status = "cancelled";
    await db().set("bookings", all);
    await db().release(`slot:${b.slot_utc}`);
    return b;
  },
};

// ---- user accounts ---------------------------------------------------------------
export type UserRecord = {
  email: string;
  name: string;
  /** scrypt$N$r$p$salt$hash (base64url). The password itself is never stored. */
  password_hash: string;
  created_at: string;
  last_login_at?: string;
};
type LoginFailures = { count: number; locked_until?: number };

const uKey = (email: string) => `users:${tenantKey(email)}`;
const fKey = (email: string) => `login-failures:${tenantKey(email)}`;

export const users = {
  get: (email: string) => db().get<UserRecord>(uKey(email)),
  /** Creates the account; false if the email is already registered (race-safe across instances). */
  async create(u: UserRecord): Promise<boolean> {
    const lock = `user-create:${tenantKey(u.email)}`;
    if (!(await db().claim(lock, 30))) return false;
    try {
      if (await db().get<UserRecord>(uKey(u.email))) return false;
      await db().set(uKey(u.email), u);
      return true;
    } finally {
      await db().release(lock);
    }
  },
  async update(email: string, patch: Partial<UserRecord>) {
    const cur = await users.get(email);
    if (cur) await db().set(uKey(email), { ...cur, ...patch });
  },
  failures: {
    get: async (email: string) => (await db().get<LoginFailures>(fKey(email))) ?? { count: 0 },
    set: (email: string, f: LoginFailures) => db().set(fKey(email), f),
    clear: (email: string) => db().set(fKey(email), { count: 0 }),
  },
};
