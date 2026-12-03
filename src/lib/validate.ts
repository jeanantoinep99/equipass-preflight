/**
 * Run a contract's checks over a parsed file. Pure function: no DOM, no network.
 */
import {
  chipFormat,
  cleanChip,
  cleanText,
  cleanUeln,
  DBT_DATE_FORMATS,
  describeUnparsedDate,
  isPlaceholderDate,
  isValidUeln,
  looksLikeScientific,
  mapSex,
  parseDate,
} from './cleaning';
import type { Mapping } from './mapping';
import { rules as defaultRules, SEVERITY_ORDER, type Contract, type Rules, type Severity } from './rules';

export interface Occurrence {
  row: number; // spreadsheet row number
  field: string;
  value: string | null; // the value found (never shown for personal fields)
  note?: string;
}

export interface IssueResult {
  code: string;
  severity: Severity;
  title: string;
  field: string;
  expected: string;
  howToFix: string;
  origin: 'dbt' | 'proposed';
  scope: 'row' | 'dataset';
  /** rows affected (dataset issues: rows in the file) */
  count: number;
  occurrences: Occurrence[];
  /** distinct sample values (not for personal fields) */
  samples: string[];
  notes: string[];
}

export interface ValidationResult {
  contract: string;
  rowCount: number;
  score: number;
  ready: boolean;
  rowsBlocking: number;
  rowsImportant: number;
  rowsInfo: number;
  rowsClean: number;
  issues: IssueResult[];
  /** checks where the contract accepts more than dbt does today */
  parityNotes: string[];
  durationMs: number;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function validate(
  headers: string[],
  rows: string[][],
  rowNumbers: number[],
  contract: Contract,
  mapping: Mapping,
  opts: { rules?: Rules; today?: Date } = {},
): ValidationResult {
  const t0 = now();
  const R = opts.rules ?? defaultRules;
  const todayIso = (opts.today ?? new Date()).toISOString().slice(0, 10);
  const issues = new Map<string, IssueResult>();
  const worst: (Severity | null)[] = new Array(rows.length).fill(null);
  const parityNotes: string[] = [];
  let datasetBlocking = false;

  const issue = (code: string, field: string, scope: 'row' | 'dataset' = 'row'): IssueResult => {
    let it = issues.get(`${code}|${field}`);
    if (!it) {
      const def = R.issues[code];
      if (!def) throw new Error(`Unknown issue code ${code}`);
      it = {
        code,
        severity: def.severity,
        title: def.title,
        field,
        expected: def.expected,
        howToFix: def.how_to_fix,
        origin: def.origin,
        scope,
        count: 0,
        occurrences: [],
        samples: [],
        notes: [],
      };
      issues.set(`${code}|${field}`, it);
    }
    return it;
  };

  const sampleSet = new Map<IssueResult, Set<string>>();
  const add = (code: string, i: number, field: string, value: string | null, personal: boolean, note?: string) => {
    const it = issue(code, field);
    it.count++;
    it.occurrences.push({ row: rowNumbers[i], field, value: personal ? null : value, note });
    if (!personal && value != null) {
      let s = sampleSet.get(it);
      if (!s) sampleSet.set(it, (s = new Set()));
      if (s.size < 5) s.add(value);
    }
    if (note && !it.notes.includes(note)) it.notes.push(note);
    const w = worst[i];
    if (w == null || SEVERITY_ORDER.indexOf(it.severity) < SEVERITY_ORDER.indexOf(w)) worst[i] = it.severity;
  };

  const col = (key: string) => mapping[key] ?? null;
  const cell = (i: number, c: number | null) => (c == null ? null : rows[i][c] ?? null);

  // ---- missing columns -----------------------------------------------------
  for (const f of contract.fields) {
    if (col(f.key) != null || !f.required) continue;
    const code = f.key === 'sex' ? 'sex_missing' : 'required_column_missing';
    const it = issue(code, f.label, 'dataset');
    it.count = rows.length;
    if (code === 'required_column_missing') it.notes.push(`No column for "${f.label}".`);
    if (it.severity === 'blocking') datasetBlocking = true;
  }

  // ---- per-field checks ---------------------------------------------------
  for (const f of contract.fields) {
    const c = col(f.key);
    if (c == null) continue;
    const formats = f.date_formats;
    if (f.checks.includes('date')) {
      const extra = formats.filter((x) => !DBT_DATE_FORMATS.includes(x));
      if (extra.length) parityNotes.push(`${f.label}: this contract accepts ${extra.join(', ')}, which dbt's parse_date macro does not read yet.`);
    }
    for (let i = 0; i < rows.length; i++) {
      const raw = cell(i, c);
      const text = cleanText(raw);
      for (const check of f.checks) {
        switch (check) {
          case 'required':
            if (text == null) add('value_missing', i, f.label, null, f.personal);
            break;
          case 'ueln': {
            const u = cleanUeln(raw);
            if (u == null) add('ueln_missing', i, f.label, null, false);
            else if (!isValidUeln(u)) add('ueln_invalid', i, f.label, raw!.trim(), false, looksLikeScientific(u) ? 'Rounded by Excel (scientific notation): the original digits are lost.' : undefined);
            break;
          }
          case 'ueln_optional': {
            const u = cleanUeln(raw);
            if (u != null && !isValidUeln(u)) add('parent_ueln_invalid', i, f.label, raw!.trim(), false);
            break;
          }
          case 'parent_missing':
            if (cleanUeln(raw) == null) add(f.key === 'dam_ueln' ? 'dam_missing' : 'sire_missing', i, f.label, null, false);
            break;
          case 'chip': {
            const ch = cleanChip(raw);
            const fmt = chipFormat(ch);
            if (fmt == null) add('chip_missing', i, f.label, null, false);
            else if (fmt === 'corrupted_export') add('chip_corrupted', i, f.label, raw!.trim(), false);
            else if (fmt === 'invalid') add('chip_invalid', i, f.label, raw!.trim(), false);
            break;
          }
          case 'date': {
            if (text == null) {
              add('birth_date_missing', i, f.label, null, false);
              break;
            }
            const d = parseDate(text, formats);
            if (d == null) add('birth_date_invalid', i, f.label, text, false, describeUnparsedDate(text));
            else if (d.iso > todayIso) add('birth_date_future', i, f.label, text, false);
            else if (isPlaceholderDate(d)) add('birth_date_placeholder', i, f.label, text, false);
            break;
          }
          case 'sex': {
            if (text == null) add('sex_value_missing', i, f.label, null, false);
            else if (mapSex(text, R.sex_mapping, contract.sex_overrides) == null) add('sex_unmapped', i, f.label, text, false);
            break;
          }
          case 'breeder_missing':
            if (text == null) add('breeder_missing', i, f.label, null, true);
            break;
        }
      }
    }
  }

  // ---- duplicates inside the file ------------------------------------------
  for (const d of contract.duplicates) {
    if (d.fields.includes('*')) {
      // extra copies of a whole row (dbt duplicate_rows counts count - 1 per group)
      const seen = new Map<string, number>();
      for (let i = 0; i < rows.length; i++) {
        const key = rows[i].map((v) => v.trim()).join('\u0001');
        const first = seen.get(key);
        if (first == null) seen.set(key, i);
        else add(d.issue_code, i, '(whole row)', null, true, undefined);
      }
      continue;
    }
    const cols = d.fields.map((k) => col(k));
    if (cols.some((c) => c == null)) continue;
    const label = d.fields.map((k) => contract.fields.find((f) => f.key === k)?.label ?? k).join(' + ');
    const clean = (k: string, v: string | null) => (k === 'chip_id' ? cleanChip(v) : k === 'ueln' ? cleanUeln(v) : cleanText(v));
    const groups = new Map<string, number[]>();
    for (let i = 0; i < rows.length; i++) {
      const parts = d.fields.map((k, j) => clean(k, cell(i, cols[j])));
      if (parts.some((p) => p == null)) continue;
      // a corrupted chip / UELN repeats by accident (9.56E+14), already reported: skip
      if (parts.some((p) => looksLikeScientific(p))) continue;
      const key = parts.join('|');
      const g = groups.get(key);
      if (g) g.push(i);
      else groups.set(key, [i]);
    }
    for (const [key, idx] of groups) {
      if (idx.length < 2) continue;
      for (const i of idx) add(d.issue_code, i, label, key, false, undefined);
    }
  }

  // ---- finish ----------------------------------------------------------------
  for (const [it, s] of sampleSet) it.samples = [...s];
  const list = [...issues.values()].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || b.count - a.count || a.code.localeCompare(b.code),
  );

  const w = contract.readiness.row_weight;
  let total = 0;
  let rowsBlocking = 0, rowsImportant = 0, rowsInfo = 0, rowsClean = 0;
  for (const s of worst) {
    if (s == null) { total += 1; rowsClean++; }
    else {
      total += w[s];
      if (s === 'blocking') rowsBlocking++;
      else if (s === 'important') rowsImportant++;
      else rowsInfo++;
    }
  }
  let score = rows.length ? (total / rows.length) * 100 : 0;
  if (datasetBlocking) score = Math.min(score, contract.readiness.dataset_blocking_cap);
  score = Math.round(score);
  const anyBlocking = list.some((i) => i.severity === 'blocking');

  return {
    contract: contract.contract,
    rowCount: rows.length,
    score,
    ready: rows.length > 0 && !anyBlocking && score >= contract.readiness.ready_threshold,
    rowsBlocking,
    rowsImportant,
    rowsInfo,
    rowsClean,
    issues: list,
    parityNotes,
    durationMs: now() - t0,
  };
}

/** "2–4, 7, 10–12" from sorted row numbers; at most `max` ranges then "+N more". */
export function formatRows(rowsIn: number[], max = 12): string {
  const rows = [...new Set(rowsIn)].sort((a, b) => a - b);
  const ranges: string[] = [];
  let shownRows = 0;
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j + 1 < rows.length && rows[j + 1] === rows[j] + 1) j++;
    if (ranges.length === max) break;
    ranges.push(i === j ? `${rows[i]}` : `${rows[i]}–${rows[j]}`);
    shownRows += j - i + 1;
    i = j + 1;
  }
  const rest = rows.length - shownRows;
  return ranges.join(', ') + (rest > 0 ? ` (+${rest} more)` : '');
}
