/**
 * Durable storage for board sessions, packages and demo bookings.
 * JSON files under .data/ (swap for Postgres in production; spec §14). Each session stores
 * its events, program object, seed and package so it can be replayed exactly (§15.4).
 */
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { BoardSession, DecisionPackage, LedgerEntry, SessionEvent } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import { LEDGER } from "@/lib/mock/data";

/** File-safe key for a tenant (the signed-in email in this version). */
export const tenantKey = (tenant: string) => createHash("sha256").update(tenant.toLowerCase()).digest("hex").slice(0, 24);

const DIR = path.join(process.cwd(), ".data");

export type SessionRecord = {
  tenant: string;
  session: BoardSession;
  events: SessionEvent[];
  package?: DecisionPackage;
  /** Inputs needed to re-run quantification (assumption edits) */
  quant_inputs?: Record<string, unknown>;
  overrides: Record<string, number>;
};

type Mem = { sessions: Map<string, SessionRecord>; bus: EventEmitter; running: Set<string>; loaded: boolean };
const g = globalThis as unknown as { __vcxoStore?: Mem };
const mem: Mem = g.__vcxoStore ?? (g.__vcxoStore = { sessions: new Map(), bus: new EventEmitter(), running: new Set(), loaded: false });
mem.bus.setMaxListeners(200);

async function ensureDir(sub = "") {
  await fs.mkdir(path.join(DIR, sub), { recursive: true });
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(path.join(DIR, file), "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(file: string, data: unknown) {
  await ensureDir(path.dirname(file));
  const tmp = path.join(DIR, `${file}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(data, null, 1));
  await fs.rename(tmp, path.join(DIR, file));
}

async function loadAll() {
  if (mem.loaded) return;
  mem.loaded = true;
  await ensureDir("sessions");
  for (const f of await fs.readdir(path.join(DIR, "sessions"))) {
    if (!f.endsWith(".json")) continue;
    const rec = await readJson<SessionRecord | null>(`sessions/${f}`, null);
    if (rec) {
      // A process restart interrupts running sessions; mark them so the UI can offer a re-run.
      if (rec.session.status === "running" || rec.session.status === "queued") rec.session.status = "error";
      mem.sessions.set(rec.session.id, rec);
    }
  }
}

export const sessions = {
  async list(tenant: string) {
    await loadAll();
    return [...mem.sessions.values()].filter((r) => r.tenant === tenant).map((r) => r.session).sort((a, b) => b.created_at.localeCompare(a.created_at));
  },
  /** Pass the tenant to enforce isolation; omit only for internal server use. */
  async get(id: string, tenant?: string) {
    await loadAll();
    const rec = mem.sessions.get(id) ?? null;
    return rec && (tenant === undefined || rec.tenant === tenant) ? rec : null;
  },
  async create(tenant: string, session: BoardSession) {
    await loadAll();
    const rec: SessionRecord = { tenant, session, events: [], overrides: {} };
    mem.sessions.set(session.id, rec);
    await writeJson(`sessions/${session.id}.json`, rec);
    return rec;
  },
  async save(rec: SessionRecord) {
    mem.sessions.set(rec.session.id, rec);
    await writeJson(`sessions/${rec.session.id}.json`, rec);
  },
  emit(id: string, event: SessionEvent) {
    const rec = mem.sessions.get(id);
    if (rec) rec.events.push(event);
    mem.bus.emit(`s:${id}`, event);
  },
  subscribe(id: string, fn: (e: SessionEvent) => void) {
    mem.bus.on(`s:${id}`, fn);
    return () => mem.bus.off(`s:${id}`, fn);
  },
  isRunning: (id: string) => mem.running.has(id),
  markRunning: (id: string, on: boolean) => (on ? mem.running.add(id) : mem.running.delete(id)),
};

// ---- ledger ------------------------------------------------------------------
export const ledger = {
  async list(tenant: string): Promise<LedgerEntry[]> {
    return readJson<LedgerEntry[]>(`ledger/${tenantKey(tenant)}.json`, []);
  },
  async add(tenant: string, entry: LedgerEntry) {
    const all = await ledger.list(tenant);
    const next = [entry, ...all.filter((e) => e.id !== entry.id)];
    await writeJson(`ledger/${tenantKey(tenant)}.json`, next);
    return entry;
  },
  /** The product tour's sample company starts with a history of committed decisions. */
  async seedSample(tenant: string) {
    if ((await ledger.list(tenant)).length) return;
    await writeJson(`ledger/${tenantKey(tenant)}.json`, LEDGER);
  },
};

// ---- company state -------------------------------------------------------------
export const companies = {
  async get(tenant: string): Promise<CompanyState | null> {
    return readJson<CompanyState | null>(`companies/${tenantKey(tenant)}.json`, null);
  },
  async save(state: CompanyState) {
    await writeJson(`companies/${tenantKey(state.tenant)}.json`, { ...state, updated_at: new Date().toISOString() });
    return companies.get(state.tenant);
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
    return readJson<Booking[]>("bookings.json", []);
  },
  async add(b: Booking) {
    const all = await bookings.list();
    if (all.some((x) => x.slot_utc === b.slot_utc && x.status === "confirmed")) return null;
    all.push(b);
    await writeJson("bookings.json", all);
    return b;
  },
  async cancel(id: string) {
    const all = await bookings.list();
    const b = all.find((x) => x.id === id);
    if (!b) return null;
    b.status = "cancelled";
    await writeJson("bookings.json", all);
    return b;
  },
};
