/** Writes tests/fixtures/alpenglow_sample.xlsx from the CSV fixture, with the chip stored as Excel would. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeXlsx, type Cell } from '../tests/helpers/xlsxWriter';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../tests/fixtures');
const lines = readFileSync(join(dir, 'alpenglow_sample.csv'), 'utf8').trim().split('\n').map((l) => l.split(';'));
const rows: Cell[][] = lines.map((cells, r) =>
  cells.map((v, c) => {
    if (r === 0 || v === '') return v || null;
    if (c === 3 && v === '9.56E+14') return { n: '1.0010000724010101E+22' }; // a chip Excel rounded
    if (c === 3 && /^\d{15}$/.test(v)) return { n: v }; // stored as a number, digits intact
    const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (c === 4 && m && +m[2] <= 12) {
      const serial = (Date.UTC(+m[3], +m[2] - 1, +m[1]) - Date.UTC(1899, 11, 30)) / 86400000;
      return { date: serial };
    }
    return v;
  }),
);
writeFileSync(join(dir, 'alpenglow_sample.xlsx'), writeXlsx(rows));
console.log('tests/fixtures/alpenglow_sample.xlsx written');
