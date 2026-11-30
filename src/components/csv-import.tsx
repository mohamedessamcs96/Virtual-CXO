"use client";

import * as React from "react";
import { Check, FileUp, TriangleExclamationPoint } from "lucide-react";
import type { MonthRow } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTrigger } from "./ui/dialog";

/**
 * File intake (spec §6.1 path 2): read a CSV, propose a column to field mapping with a confidence per
 * column, let the CEO confirm or correct it, then load. The mapping is deterministic code; nothing is
 * sent to a model. Mappings below 0.8 confidence always ask for confirmation, and an accepted mapping is
 * remembered for next month's file.
 */

const FIELDS = [
  { key: "period", label: "Month", words: ["period", "month", "date", "mth", "الشهر", "التاريخ"] },
  { key: "revenue", label: "Revenue", words: ["revenue", "sales", "turnover", "income", "الإيرادات", "المبيعات"] },
  { key: "direct_cost", label: "Direct cost", words: ["direct cost", "cogs", "cost of sales", "cost of goods", "cost of revenue", "direct", "التكلفة المباشرة"] },
  { key: "opex", label: "Operating expense", words: ["operating expense", "opex", "overhead", "operating cost", "expenses", "المصروفات"] },
  { key: "cash", label: "Cash at month end", words: ["cash", "bank", "closing cash", "cash balance", "النقد"] },
] as const;
type FieldKey = (typeof FIELDS)[number]["key"];

function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", ";", "\t"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let cell = "";
  let row: string[] = [];
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z؀-ۿ ]/g, " ").replace(/\s+/g, " ").trim();

function propose(headers: string[]): Record<FieldKey, { col: number; conf: number } | null> {
  const out = {} as Record<FieldKey, { col: number; conf: number } | null>;
  const used = new Set<number>();
  for (const f of FIELDS) {
    let best: { col: number; conf: number } | null = null;
    headers.forEach((h, i) => {
      if (used.has(i)) return;
      const n = norm(h);
      let conf = 0;
      for (const w of f.words) {
        if (n === w) conf = Math.max(conf, 1);
        else if (n.includes(w) || w.includes(n)) conf = Math.max(conf, n.length >= 3 ? 0.85 : 0.5);
      }
      if (conf > (best?.conf ?? 0)) best = { col: i, conf };
    });
    if (best) used.add((best as { col: number }).col);
    out[f.key] = best;
  }
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function toPeriod(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  m = s.match(/^([A-Za-z]{3})[a-z]*[ -/']*(\d{2,4})$/);
  if (m) {
    const i = MONTHS.indexOf(m[1].toLowerCase());
    if (i >= 0) return `${m[2].length === 2 ? "20" + m[2] : m[2]}-${String(i + 1).padStart(2, "0")}`;
  }
  return null;
}
const toNum = (s: string | undefined): number | null => {
  if (s == null) return null;
  const neg = /^\(.*\)$/.test(s.trim());
  const t = s.replace(/[,\s()]/g, "").replace(/[^\d.\-]/g, "");
  if (!t || t === "-" || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
};

const TEMPLATE_KEY = "vcxo-mapping-templates";

export function CsvImport({ onLoad }: { onLoad: (months: MonthRow[]) => void }) {
  const [open, setOpen] = React.useState(false);
  const [rows, setRows] = React.useState<string[][] | null>(null);
  const [map, setMap] = React.useState<Record<FieldKey, { col: number; conf: number } | null> | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [remembered, setRemembered] = React.useState(false);

  const reset = () => {
    setRows(null);
    setMap(null);
    setErr(null);
    setRemembered(false);
  };

  const onFile = async (f: File | undefined) => {
    reset();
    if (!f) return;
    if (!/\.(csv|tsv|txt)$/i.test(f.name)) return setErr("Export your sheet as CSV from Excel (File → Save As → CSV) and upload that.");
    if (f.size > 2_000_000) return setErr("That file is larger than 2 MB. Upload just the monthly totals.");
    const parsed = parseCsv(await f.text());
    if (parsed.length < 2) return setErr("We couldn't find a header row and data rows in that file.");
    const headers = parsed[0];
    let proposal = propose(headers);
    try {
      const saved = JSON.parse(localStorage.getItem(TEMPLATE_KEY) ?? "{}")[headers.map(norm).join("|")];
      if (saved) {
        proposal = Object.fromEntries(FIELDS.map((fl) => [fl.key, saved[fl.key] != null ? { col: saved[fl.key], conf: 1 } : null])) as typeof proposal;
        setRemembered(true);
      }
    } catch {}
    setRows(parsed);
    setMap(proposal);
  };

  const headers = rows?.[0] ?? [];
  const needsReview = map ? FIELDS.some((f) => !map[f.key] || map[f.key]!.conf < 0.8) : false;
  const complete = map && FIELDS.every((f) => map[f.key]);

  const load = () => {
    if (!rows || !map) return;
    const out: MonthRow[] = [];
    for (const r of rows.slice(1)) {
      const period = toPeriod(r[map.period!.col] ?? "");
      if (!period) continue;
      out.push({ period, revenue: toNum(r[map.revenue!.col]), direct_cost: toNum(r[map.direct_cost!.col]), opex: toNum(r[map.opex!.col]), cash: toNum(r[map.cash!.col]) });
    }
    if (!out.length) return setErr("No rows had a month we could read. Use dates like 2026-01, Jan 2026 or 01/2026.");
    out.sort((a, b) => a.period.localeCompare(b.period));
    try {
      const all = JSON.parse(localStorage.getItem(TEMPLATE_KEY) ?? "{}");
      all[headers.map(norm).join("|")] = Object.fromEntries(FIELDS.map((f) => [f.key, map[f.key]!.col]));
      localStorage.setItem(TEMPLATE_KEY, JSON.stringify(all));
    } catch {}
    onLoad(out.slice(-36));
    setOpen(false);
    reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm">
          <FileUp /> Upload a file
        </Button>
      </DialogTrigger>
      <DialogContent title="Upload your monthly numbers" description="Upload a CSV with one row per month. We propose which column is which, and you confirm before anything is loaded." className="max-w-2xl">
        <div className="space-y-5 p-5">
          <input type="file" accept=".csv,.tsv,.txt,text/csv" aria-label="Choose a CSV file" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm file:me-3 file:rounded-lg file:border file:bg-card file:px-3 file:py-1.5 file:text-[13px] file:font-medium" />
          {err ? (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px]">
              <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /> {err}
            </p>
          ) : null}
          {rows && map ? (
            <>
              {remembered ? <p className="text-[13px] text-muted-foreground">We recognised this layout from your last upload and reused its mapping.</p> : null}
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-start text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="pb-1.5 text-start font-medium">What we need</th>
                    <th scope="col" className="pb-1.5 text-start font-medium">Column in your file</th>
                    <th scope="col" className="pb-1.5 text-start font-medium">Confidence</th>
                    <th scope="col" className="pb-1.5 text-start font-medium">First row</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {FIELDS.map((f) => {
                    const m = map[f.key];
                    const low = !m || m.conf < 0.8;
                    return (
                      <tr key={f.key}>
                        <th scope="row" className="py-2 pe-3 text-start font-medium">{f.label}</th>
                        <td className="py-2 pe-3">
                          <select
                            aria-label={`Column for ${f.label}`}
                            value={m?.col ?? ""}
                            onChange={(e) => setMap({ ...map, [f.key]: e.target.value === "" ? null : { col: Number(e.target.value), conf: 1 } })}
                            className={cn("h-8 w-full rounded-lg border bg-card px-2 text-[13px]", low && "border-warning")}
                          >
                            <option value="">Not in my file</option>
                            {headers.map((h, i) => (
                              <option key={i} value={i}>
                                {h || `Column ${i + 1}`}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 pe-3">{!m ? <Badge tone="danger">Missing</Badge> : m.conf >= 0.8 ? <Badge tone="success">{Math.round(m.conf * 100)}%</Badge> : <Badge tone="warning">{Math.round(m.conf * 100)}% · check</Badge>}</td>
                        <td className="num py-2 text-muted-foreground">{m ? rows[1]?.[m.col] : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {needsReview ? <p className="text-[13px] text-muted-foreground">Columns under 80% confidence need your confirmation. Check the highlighted rows, then load.</p> : null}
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={load} disabled={!complete}>
                  <Check /> Load {rows.length - 1} rows
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
