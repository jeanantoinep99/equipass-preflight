/**
 * One block per macro in equipass-data-pipeline/dbt/macros/cleaning.sql.
 * Expected values are what PostgreSQL returns for the same input.
 */
import { describe, expect, it } from 'vitest';
import {
  chipFormat,
  cleanChip,
  cleanText,
  cleanUeln,
  isPlaceholderDate,
  isValidUeln,
  mapSex,
  parseDate,
} from '../src/lib/cleaning';

describe('clean_text', () => {
  it.each([
    [null, null],
    ['', null],
    ['   ', null],
    ['-', null],
    ['  - ', null],
    ['  Alpenglow ', 'Alpenglow'],
    ['\tTab', '\tTab'], // btrim only trims spaces
  ])('%j -> %j', (input, out) => expect(cleanText(input)).toBe(out));
});

describe('clean_ueln + is_valid_ueln', () => {
  it.each([
    ['756 001 000012345', '756001000012345', true],
    ['724015a00012345', '724015A00012345', true],
    ['DE 431310000001', 'DE431310000001', false], // country must be 3 digits
    ['7.24015E+14', '7.24015E+14', false],
    ['75600100001234', '75600100001234', false], // 14 characters
    ['', null, null],
    ['   ', null, null],
  ])('%j -> %j valid=%j', (input, cleaned, valid) => {
    const c = cleanUeln(input);
    expect(c).toBe(cleaned);
    expect(isValidUeln(c)).toBe(valid);
  });
});

describe('clean_chip + chip_format', () => {
  it.each([
    ['956000012345678', 'iso_15_digit'],
    ['956 000 012 345 678', 'iso_15_digit'],
    ['0a1b2c3d4e', 'legacy_10_char'],
    ['9.56E+14', 'corrupted_export'],
    ['9,56E+14', 'invalid'], // the macro only knows the dot; a comma decimal falls through to invalid
    ['1.00100007240101e+22', 'corrupted_export'],
    ['9.56e14', 'corrupted_export'],
    ['95600001234567', 'invalid'],
    ['ABC', 'invalid'],
    ['', null],
  ])('%j -> %j', (input, fmt) => expect(chipFormat(cleanChip(input))).toBe(fmt));
});

describe('parse_date', () => {
  it('reads ISO, also with a time after it', () => {
    expect(parseDate('1995-03-22')?.iso).toBe('1995-03-22');
    expect(parseDate('1995-03-22 10:30:00')?.iso).toBe('1995-03-22');
  });
  it('reads DD/MM/YYYY', () => expect(parseDate('22/03/1995')?.iso).toBe('1995-03-22'));
  it('does not read formats the macro does not know', () => {
    expect(parseDate('22.03.1995')).toBeNull();
    expect(parseDate('3/22/95')).toBeNull();
    expect(parseDate('42084')).toBeNull();
  });
  it('reads DD.MM.YYYY only when the contract allows it', () =>
    expect(parseDate('22.03.1995', ['iso', 'dmy_slash', 'dmy_dot'])?.iso).toBe('1995-03-22'));
  it('rejects impossible dates (Postgres raises an error)', () => {
    expect(parseDate('30/02/2015')).toBeNull();
    expect(parseDate('05/22/2017')).toBeNull(); // month 22
    expect(parseDate('2015-13-01')).toBeNull();
  });
  it('flags 1 January as a placeholder', () => {
    expect(isPlaceholderDate(parseDate('01/01/2015'))).toBe(true);
    expect(isPlaceholderDate(parseDate('2015-01-02'))).toBe(false);
  });
});

describe('sex mapping', () => {
  const m = { stute: 'female', hengst: 'male', wallach: 'gelding', hembra: 'female', etalon: 'male' };
  it('ignores case, accents and punctuation', () => {
    expect(mapSex('STUTE', m)).toBe('female');
    expect(mapSex('Étalon', m)).toBe('male');
    expect(mapSex(' Wallach. ', m)).toBe('gelding');
  });
  it('applies partner overrides', () => expect(mapSex('H', m, { h: 'female' })).toBe('female'));
  it('returns null for unknown codes', () => expect(mapSex('X', m)).toBeNull());
});
