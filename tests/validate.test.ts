import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoMap } from '../src/lib/mapping';
import { parseCsvText, detectEncoding } from '../src/lib/parse';
import { buildTextReport } from '../src/lib/report';
import { rules } from '../src/lib/rules';
import { formatRows, validate } from '../src/lib/validate';
import { readXlsx, numberToText, serialToIso } from '../src/lib/xlsx';
import { writeXlsx } from './helpers/xlsxWriter';

const fixture = readFileSync(join(__dirname, 'fixtures/alpenglow_sample.csv'), 'utf8');
const swiss = rules.contracts.find((c) => c.contract === 'swiss_equestrian')!;
const TODAY = new Date('2026-12-03T12:00:00Z');

function check(text: string, contract = swiss) {
  const f = parseCsvText(text, 'x.csv');
  const mapping = autoMap(f.headers, contract);
  return { f, mapping, r: validate(f.headers, f.rows, f.rowNumbers, contract, mapping, { today: TODAY }) };
}
const rowsOf = (r: ReturnType<typeof check>['r'], code: string) =>
  r.issues.filter((i) => i.code === code).flatMap((i) => i.occurrences.map((o) => o.row));

describe('Alpenglow fixture (acceptance criteria)', () => {
  const { f, r, mapping } = check(fixture);

  it('detects the semicolon and maps every column by header', () => {
    expect(f.delimiter).toBe(';');
    expect(Object.values(mapping).every((v) => v != null)).toBe(true);
  });

  it('Alpenglow (row 2): chip_corrupted, blocking', () => {
    const it2 = r.issues.find((i) => i.code === 'chip_corrupted')!;
    expect(it2.severity).toBe('blocking');
    expect(rowsOf(r, 'chip_corrupted')).toEqual([2]);
    expect(it2.samples).toEqual(['9.56E+14']);
  });

  it('Alpen Glow (row 3): ueln_missing and chip_missing', () => {
    expect(rowsOf(r, 'ueln_missing')).toEqual([3]);
    expect(rowsOf(r, 'chip_missing')).toEqual([3]);
    expect(rowsOf(r, 'birth_date_placeholder')).toContain(3);
  });

  it('finds the other planted problems', () => {
    expect(rowsOf(r, 'ueln_invalid')).toEqual([5]);
    expect(rowsOf(r, 'sex_unmapped')).toEqual([6]);
    expect(rowsOf(r, 'birth_date_invalid')).toEqual([7]);
    expect(rowsOf(r, 'birth_date_future')).toEqual([11]);
    expect(rowsOf(r, 'parent_ueln_invalid')).toEqual([11]);
    expect(rowsOf(r, 'duplicate_rows')).toEqual([9]);
    expect(rowsOf(r, 'ueln_duplicate').sort((a, b) => a - b)).toEqual([4, 9]);
    expect(rowsOf(r, 'chip_duplicate').sort((a, b) => a - b)).toEqual([4, 8, 9]);
    expect(rowsOf(r, 'breeder_missing').sort((a, b) => a - b)).toEqual([3, 12]);
  });

  it('is not ready and scores below the threshold', () => {
    expect(r.ready).toBe(false);
    expect(r.score).toBeLessThan(90);
    expect(r.rowCount).toBe(12);
  });

  it('report has counts and row numbers, never names or values', () => {
    const text = buildTextReport(f, swiss, r, TODAY);
    expect(text).toContain('chip_corrupted');
    for (const secret of ['Alpenglow', 'Alpen Glow', 'Bergkristall', 'Example Stud', '9.56E+14', '756001000012345', 'CH-10001']) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('dataset-level issues', () => {
  it('no sex column -> sex_missing for the whole file (as in dbt) and the score is capped', () => {
    const { r } = check('UELN;Chip;Name;Date of birth\n756001000012345;956000012345678;A;22/03/2014\n');
    const sex = r.issues.find((i) => i.code === 'sex_missing')!;
    expect(sex.scope).toBe('dataset');
    expect(sex.severity).toBe('blocking');
    expect(r.score).toBeLessThanOrEqual(swiss.readiness.dataset_blocking_cap);
  });

  it('a clean file is ready with score 100', () => {
    const { r } = check(
      'UELN,Chip ID,Name,Date of birth,Sex,Sire UELN,Dam UELN,Breeder\n756001000012345,956000012345678,A,22/03/2014,mare,756001000011111,756001000022222,B\n',
    );
    expect(r.issues).toEqual([]);
    expect(r.score).toBe(100);
    expect(r.ready).toBe(true);
  });
});

describe('encoding and delimiter', () => {
  it('falls back to Windows-1252 when the bytes are not UTF-8', () => {
    const bytes = new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0x46, 0xf6, 0x68, 0x6e]); // "Name\nFöhn" in cp1252
    const { text, encoding } = detectEncoding(bytes);
    expect(encoding).toMatch(/1252/);
    expect(text).toBe('Name\nFöhn');
  });
  it('strips a UTF-8 BOM', () => {
    const { text } = detectEncoding(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]));
    expect(text).toBe('A');
  });
  it('reads comma-separated files', () => expect(parseCsvText('a,b\n1,2').delimiter).toBe(','));
});

describe('XLSX reader matches scripts/load_raw.py cell_to_text', () => {
  it.each([
    ['724002012118379', '724002012118379'],
    ['2005', '2005'],
    ['956000012345678', '956000012345678'],
    ['1.0010000724010101E+22', '1.00100007240101e+22'],
    ['1234567890123456.0', '1234567890123456.0'],
    ['114.64', '114.64'],
  ])('<v>%s</v> -> %s', (v, out) => expect(numberToText(v)).toBe(out));

  it('date cells become ISO', () => {
    expect(serialToIso(34780)).toBe('1995-03-22');
    expect(serialToIso(34780.5)).toBe('1995-03-22 12:00:00');
  });

  it('reads a workbook end to end', () => {
    const bytes = writeXlsx([
      ['Name', 'UELN', 'Chip ID', 'Date of birth', 'Sex'],
      ['Alpenglow', '756001000012345', { n: '1.0010000724010101E+22' }, { date: 42504 }, 'Stute'],
      [null, null, null, null, null],
      ['Alpen Glow', null, null, { date: 42005 }, { b: true }],
    ]);
    const s = readXlsx(bytes);
    expect(s.headers).toEqual(['Name', 'UELN', 'Chip ID', 'Date of birth', 'Sex']);
    expect(s.rows[0]).toEqual(['Alpenglow', '756001000012345', '1.00100007240101e+22', '2016-05-14', 'Stute']);
    expect(s.rows[1]).toEqual(['Alpen Glow', '', '', '2015-01-01', 'TRUE']);
    expect(s.rowNumbers).toEqual([2, 4]); // empty row 3 skipped, numbering kept
  });
});

describe('performance', () => {
  it('validates 16,000 rows in well under 10 seconds', () => {
    const lines = ['UELN;Chip ID;Name;Date of birth;Sex;Sire UELN;Dam UELN;Breeder'];
    for (let i = 0; i < 16000; i++) {
      const id = String(i).padStart(9, '0');
      lines.push(`756001${id};956000${id};Horse ${i};${String((i % 28) + 1).padStart(2, '0')}/0${(i % 9) + 1}/2010;${i % 7 === 0 ? 'X' : 'Stute'};;;`);
    }
    const t0 = performance.now();
    const { r } = check(lines.join('\n'));
    const ms = performance.now() - t0;
    expect(r.rowCount).toBe(16000);
    expect(ms).toBeLessThan(10_000);
    console.log(`16,000 rows parsed + validated in ${Math.round(ms)} ms`);
  });
});

describe('formatRows', () => {
  it('collapses ranges', () => expect(formatRows([7, 2, 3, 4, 10, 11])).toBe('2–4, 7, 10–11'));
  it('truncates', () => expect(formatRows([1, 3, 5, 7], 2)).toBe('1, 3 (+2 more)'));
});

describe('rules.json', () => {
  it('every dbt catalogue code is present with the same severity', () => {
    const csv = readFileSync(join(__dirname, '../ref/quality_issue_catalogue.csv'), 'utf8').trim().split('\n').slice(1);
    for (const line of csv) {
      const [code, severity] = line.split(',');
      expect(rules.issues[code]?.severity).toBe(severity);
      expect(rules.issues[code]?.origin).toBe('dbt');
    }
  });
});
