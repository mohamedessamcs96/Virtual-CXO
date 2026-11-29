/**
 * Durable storage for board sessions, packages and demo bookings.
 * JSON files under .data/ (swap for Postgres in production; spec §14). Each session stores
 * its events, program object, seed and package so it can be replayed exactly (§15.4).
 */
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { BoardSession, DecisionPackage, LedgerEntry, SessionEvent } from "@/lib/types";
import { LEDGER } from "@/lib/mock/data";

const DIR = path.join(process.cwd(), ".data");

export type SessionRecord = {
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
  async list() {
    await loadAll();
    return [...mem.sessions.values()].map((r) => r.session).sort((a, b) => b.created_at.localeCompare(a.created_at));
  },
  async get(id: string) {
    await loadAll();
    return mem.sessions.get(id) ?? null;
  },
  async create(session: BoardSession) {
    await loadAll();
    const rec: SessionRecord = { session, events: [], overrides: {} };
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
  async list(): Promise<LedgerEntry[]> {
    const stored = await readJson<LedgerEntry[] | null>("ledger.json", null);
    return stored ?? [...LEDGER];
  },
  async add(entry: LedgerEntry) {
    const all = await ledger.list();
    const next = [entry, ...all.filter((e) => e.id !== entry.id)];
    await writeJson("ledger.json", next);
    return entry;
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
