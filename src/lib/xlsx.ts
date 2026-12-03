/**
 * Minimal XLSX reader: first worksheet -> rows of text.
 *
 * Mirrors cell_to_text() in scripts/load_raw.py so the validator sees exactly the text dbt sees:
 *   - integers stay whole: 724002012118379
 *   - whole numbers below 1e15 lose the ".0"
 *   - numbers too large to be exact (>= 1e15) are written like Python repr (1.00100007240101e+22),
 *     so the corruption stays visible
 *   - date-formatted cells become ISO (1995-03-22), with the time only when it is not midnight
 *   - booleans become TRUE / FALSE
 *
 * Why not SheetJS: the npm "xlsx" package is frozen at 0.18.5 (known CVEs) and the maintained build is only
 * served from cdn.sheetjs.com. This reader is ~200 lines, has no network access and is easy to keep in line
 * with load_raw.py. Swap in SheetJS later if richer formats (xls, ods) are needed.
 */
import { unzipSync, strFromU8 } from 'fflate';

export interface SheetData {
  sheetName: string;
  headers: string[];
  /** data rows, '' for an empty cell */
  rows: string[][];
  /** spreadsheet row number of each data row (header = 1 when it is the first row) */
  rowNumbers: number[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()];
  }).replace(/_x([0-9A-F]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
}

/** Text of an <si> or <is>: all <t> in runs, without phonetic <rPh> runs. */
function richText(xml: string): string {
  const noPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of noPhonetic.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) out += decodeXml(m[1] ?? '');
  return out;
}

const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function isDateFormatCode(code: string): boolean {
  const stripped = code
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '')
    .replace(/_./g, '')
    .replace(/\*./g, '');
  if (/general/i.test(stripped)) return false;
  return /[dmyhs]/i.test(stripped);
}

/** Python repr() of a float, for the cases cell_to_text() hands to repr. */
export function pythonFloatRepr(v: number): string {
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : v < 0 ? '-inf' : 'nan';
  const abs = Math.abs(v);
  if (abs !== 0 && (abs >= 1e16 || abs < 1e-4)) {
    // shortest round-trip digits, exponent with sign and at least 2 digits
    const [mant, exp] = v.toExponential().split('e');
    const e = parseInt(exp, 10);
    const sign = e < 0 ? '-' : '+';
    return `${mant}e${sign}${String(Math.abs(e)).padStart(2, '0')}`;
  }
  const s = String(v);
  return Number.isInteger(v) ? `${s}.0` : s;
}

/** cell_to_text() for a numeric cell that is not a date. `raw` is the <v> text as stored. */
export function numberToText(raw: string): string {
  const t = raw.trim();
  // openpyxl reads a value without '.', 'e' or 'E' as int -> str(int)
  if (/^-?\d+$/.test(t)) return String(BigInt(t));
  const v = Number(t);
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
  return pythonFloatRepr(v);
}

function pad(n: number, w = 2) {
  return String(n).padStart(w, '0');
}

/** Excel serial -> ISO date (or 'YYYY-MM-DD HH:MM:SS' when the time is not midnight). */
export function serialToIso(serial: number, date1904 = false): string {
  // Excel's 1900 system counts the fake 29 Feb 1900; openpyxl corrects for serials < 61.
  let days = serial;
  if (!date1904 && days < 61) days += 1;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const ms = Math.round((epoch + days * 86400000) / 1000) * 1000;
  const d = new Date(ms);
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const secs = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
  if (secs === 0) return date;
  return `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)![0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const p of target.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

export function readXlsx(buffer: ArrayBuffer | Uint8Array): SheetData {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const files = unzipSync(bytes, {
    filter: (f) => /^(xl\/(workbook\.xml|styles\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml))$/i.test(f.name),
  });
  const get = (p: string) => {
    const key = Object.keys(files).find((k) => k.toLowerCase() === p.toLowerCase());
    return key ? strFromU8(files[key]) : null;
  };

  const workbook = get('xl/workbook.xml');
  if (!workbook) throw new Error('Not an Excel workbook (xl/workbook.xml missing).');
  const date1904 = /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(workbook);
  const firstSheet = workbook.match(/<sheet\b[^>]*>/);
  if (!firstSheet) throw new Error('The workbook has no sheet.');
  const sheetName = attr(firstSheet[0], 'name') ?? 'Sheet1';
  const rid = attr(firstSheet[0], 'r:id');

  let sheetPath = 'xl/worksheets/sheet1.xml';
  const rels = get('xl/_rels/workbook.xml.rels');
  if (rels && rid) {
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if (attr(m[0], 'Id') === rid) sheetPath = resolvePath('xl/workbook.xml', attr(m[0], 'Target')!);
    }
  }
  const sheet = get(sheetPath);
  if (!sheet) throw new Error(`Worksheet ${sheetPath} not found.`);

  const shared: string[] = [];
  const sst = get('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) shared.push(richText(m[1] ?? ''));

  // styles: which cellXfs index is a date format
  const dateStyle: boolean[] = [];
  const styles = get('xl/styles.xml');
  if (styles) {
    const custom = new Map<number, string>();
    for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode') ?? '');
    const xfs = styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
    if (xfs) {
      for (const m of xfs[1].matchAll(/<xf\b[^>]*>/g)) {
        const id = Number(attr(m[0], 'numFmtId') ?? 0);
        dateStyle.push(custom.has(id) ? isDateFormatCode(custom.get(id)!) : BUILTIN_DATE_FMTS.has(id));
      }
    }
  }

  const grid: { r: number; cells: (string | null)[] }[] = [];
  const sheetData = sheet.match(/<sheetData\b[^>]*>([\s\S]*)<\/sheetData>/)?.[1] ?? '';
  let implicitRow = 0;
  for (const rm of sheetData.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
    const rowAttr = rm[1] ?? '';
    const rAttr = rowAttr.match(/\sr="(\d+)"/);
    const r = rAttr ? Number(rAttr[1]) : implicitRow + 1;
    implicitRow = r;
    const cells: (string | null)[] = [];
    let implicitCol = -1;
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c${cm[1]}>`;
      const ref = attr(tag, 'r');
      const c = ref ? colIndex(ref) : implicitCol + 1;
      implicitCol = c;
      const t = attr(tag, 't') ?? 'n';
      const s = Number(attr(tag, 's') ?? 0);
      const inner = cm[2] ?? '';
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let text: string | null = null;
      if (t === 's') text = v != null ? shared[Number(v)] ?? '' : null;
      else if (t === 'inlineStr') text = richText(inner.match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? '');
      else if (t === 'str') text = v != null ? decodeXml(v) : null;
      else if (t === 'b') text = v == null ? null : v === '1' ? 'TRUE' : 'FALSE';
      else if (t === 'e') text = v != null ? decodeXml(v) : null;
      else if (t === 'd') text = v != null ? decodeXml(v).replace(/T00:00:00(\.0+)?Z?$/, '').replace('T', ' ') : null;
      else if (v != null && v !== '') text = dateStyle[s] ? serialToIso(Number(v), date1904) : numberToText(v);
      if (text === '') text = null;
      cells[c] = text;
    }
    grid.push({ r, cells });
  }

  if (grid.length === 0) return { sheetName, headers: [], rows: [], rowNumbers: [] };
  const headerRow = grid[0];
  const width = Math.max(headerRow.cells.length, 0);
  const headers = Array.from({ length: width }, (_, i) => headerRow.cells[i] ?? '');
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  for (const g of grid.slice(1)) {
    const vals = Array.from({ length: width }, (_, i) => g.cells[i] ?? null);
    if (vals.every((x) => x == null)) continue; // load_raw.py skips empty rows
    rows.push(vals.map((x) => x ?? ''));
    rowNumbers.push(g.r);
  }
  return { sheetName, headers, rows, rowNumbers };
}
