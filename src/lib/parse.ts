/**
 * File -> table of text. Everything is read as text: nothing is converted to a number,
 * so 9.56E+14 stays visible as the corrupted value it is.
 */
import Papa from 'papaparse';
import { readXlsx } from './xlsx';

export interface ParsedFile {
  fileName: string;
  kind: 'csv' | 'xlsx';
  headers: string[];
  rows: string[][];
  /** row number as the partner sees it in Excel (header = row 1) */
  rowNumbers: number[];
  encoding?: string;
  delimiter?: string;
  sheetName?: string;
  warnings: string[];
}

export function detectEncoding(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8 (with BOM)' };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16 LE' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16 BE' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' };
  } catch {
    // Excel "CSV" on Windows: Western European code page
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'Windows-1252 (Latin-1)' };
  }
}

const DELIMITER_NAMES: Record<string, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' };
export const delimiterName = (d?: string) => (d ? DELIMITER_NAMES[d] ?? JSON.stringify(d) : '');

export function parseCsvText(text: string, fileName = 'file.csv', encoding = 'UTF-8'): ParsedFile {
  const res = Papa.parse<string[]>(text, {
    delimitersToGuess: [';', ',', '\t', '|'],
    skipEmptyLines: false,
    dynamicTyping: false,
  });
  const all = res.data;
  const warnings: string[] = [];
  const headerIdx = all.findIndex((r) => r.some((c) => c.trim() !== ''));
  if (headerIdx < 0) return { fileName, kind: 'csv', headers: [], rows: [], rowNumbers: [], encoding, delimiter: res.meta.delimiter, warnings: ['The file is empty.'] };
  const headers = all[headerIdx].map((h) => h.trim());
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  let ragged = 0;
  for (let i = headerIdx + 1; i < all.length; i++) {
    const r = all[i];
    if (r.every((c) => c.trim() === '')) continue;
    if (r.length !== headers.length) ragged++;
    const row = Array.from({ length: headers.length }, (_, j) => r[j] ?? '');
    rows.push(row);
    rowNumbers.push(i + 1);
  }
  if (ragged) warnings.push(`${ragged} row(s) have a different number of columns than the header. Check for stray delimiters.`);
  if (encoding.startsWith('Windows')) warnings.push('The file is not UTF-8. Accents were read as Windows-1252; please export as UTF-8 if you can.');
  return { fileName, kind: 'csv', headers, rows, rowNumbers, encoding, delimiter: res.meta.delimiter, warnings };
}

export async function parseFile(file: File): Promise<ParsedFile> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const name = file.name;
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (/\.xls$/i.test(name) && !isZip) {
    throw new Error('Old .xls files are not supported. Save the file as .xlsx or CSV (UTF-8) and try again.');
  }
  if (isZip || /\.xlsx$/i.test(name)) {
    const s = readXlsx(buf);
    return { fileName: name, kind: 'xlsx', headers: s.headers.map((h) => h.trim()), rows: s.rows, rowNumbers: s.rowNumbers, sheetName: s.sheetName, warnings: [] };
  }
  const { text, encoding } = detectEncoding(buf);
  return parseCsvText(text, name, encoding);
}
