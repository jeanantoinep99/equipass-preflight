/**
 * TypeScript port of dbt/macros/cleaning.sql.
 *
 * Every function mirrors one macro and keeps PostgreSQL semantics:
 *   - btrim() trims spaces only (not tabs or newlines)
 *   - '\s' in a Postgres regex is any whitespace
 *   - NULL is `null` here; the validator treats '' and null the same way dbt does after clean_text
 *
 * If you change a macro, change the function here and its test in tests/cleaning.test.ts.
 */

/** Postgres btrim(x): remove leading and trailing spaces (only the space character). */
export function btrim(value: string): string {
  return value.replace(/^ +| +$/g, '');
}

/** clean_text: empty / whitespace / placeholder dash -> null, otherwise trimmed text. */
export function cleanText(value: string | null | undefined): string | null {
  if (value == null) return null;
  const t = btrim(value);
  if (t === '' || t === '-') return null;
  return t;
}

/** clean_ueln: remove all whitespace, upper-case, '' -> null. */
export function cleanUeln(value: string | null | undefined): string | null {
  if (value == null) return null;
  const v = value.replace(/\s/g, '').toUpperCase();
  return v === '' ? null : v;
}

/** is_valid_ueln: 3 digits (country) + 3 alphanumerics (database) + 9 alphanumerics. Expects a cleaned value. */
export function isValidUeln(cleaned: string | null): boolean | null {
  if (cleaned == null) return null;
  return /^[0-9]{3}[0-9A-Z]{3}[0-9A-Z]{9}$/.test(cleaned);
}

/** clean_chip: remove all whitespace, upper-case, '' -> null. */
export function cleanChip(value: string | null | undefined): string | null {
  return cleanUeln(value);
}

export type ChipFormat = 'iso_15_digit' | 'legacy_10_char' | 'corrupted_export' | 'invalid';

/** chip_format: classify a cleaned microchip. */
export function chipFormat(cleaned: string | null): ChipFormat | null {
  if (cleaned == null) return null;
  if (/^[0-9]{15}$/.test(cleaned)) return 'iso_15_digit';
  if (/^[0-9A-F]{10}$/.test(cleaned)) return 'legacy_10_char';
  if (/^[0-9.]+e[+-]?[0-9]+$/i.test(cleaned)) return 'corrupted_export';
  return 'invalid';
}

/** A UELN damaged the same way (7.24015E+14): useful for a clearer message, same issue code. */
export function looksLikeScientific(value: string | null): boolean {
  return value != null && /^[0-9.,]+e[+-]?[0-9]+$/i.test(value.replace(/\s/g, ''));
}

export type DateFormat = 'iso' | 'dmy_slash' | 'dmy_dot';

/** Formats dbt's parse_date understands today. Others are validator-only until the macro is extended. */
export const DBT_DATE_FORMATS: DateFormat[] = ['iso', 'dmy_slash'];

export interface ParsedDate {
  /** ISO yyyy-mm-dd */
  iso: string;
  year: number;
  month: number;
  day: number;
  format: DateFormat;
}

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

/**
 * parse_date: ISO (1995-03-22, from the xlsx loader) or DD/MM/YYYY (CSV exports).
 * Postgres raises an error on an impossible date (2015-02-30): dbt would fail the model.
 * Here that is `null` and the validator reports birth_date_invalid instead.
 *
 * `formats` lets a contract accept more formats (dmy_dot = 22.03.2015).
 */
export function parseDate(value: string | null | undefined, formats: DateFormat[] = DBT_DATE_FORMATS): ParsedDate | null {
  if (value == null) return null;
  const t = btrim(value);
  let m: RegExpMatchArray | null;
  let y: number, mo: number, d: number, format: DateFormat;
  if (formats.includes('iso') && (m = t.match(/^(\d{4})-(\d{2})-(\d{2})/))) {
    [y, mo, d, format] = [+m[1], +m[2], +m[3], 'iso'];
  } else if (formats.includes('dmy_slash') && (m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/))) {
    [y, mo, d, format] = [+m[3], +m[2], +m[1], 'dmy_slash'];
  } else if (formats.includes('dmy_dot') && (m = t.match(/^(\d{2})\.(\d{2})\.(\d{4})/))) {
    [y, mo, d, format] = [+m[3], +m[2], +m[1], 'dmy_dot'];
  } else {
    return null;
  }
  if (!validYmd(y, mo, d)) return null;
  const iso = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { iso, year: y, month: mo, day: d, format };
}

/** Why a date did not parse, to write a precise fix instruction. */
export function describeUnparsedDate(value: string): string {
  const t = btrim(value);
  if (/^\d{4,5}(\.\d+)?$/.test(t)) return 'looks like an Excel serial number (date exported as a number)';
  if (/^\d{1,2}\/\d{1,2}\/\d{2}$/.test(t)) return 'two-digit year (e.g. 3/22/15)';
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m && +m[2] > 12) return 'month and day look swapped (MM/DD/YYYY)';
  if (/^\d{2}\.\d{2}\.\d{4}/.test(t)) return 'dotted date (DD.MM.YYYY) not accepted for this partner';
  if (/^\d{4}$/.test(t)) return 'year only';
  if (/^(\d{4})-(\d{2})-(\d{2})/.test(t) || /^\d{2}\/\d{2}\/\d{4}/.test(t)) return 'impossible date (e.g. 30 February)';
  return 'unknown date format';
}

/** birth_date_is_placeholder in stg_fei__horses: 1 January. */
export function isPlaceholderDate(d: ParsedDate | null): boolean {
  return d != null && d.month === 1 && d.day === 1;
}

/** Normalise a free-text code for lookups: lower case, no accents, no punctuation, single spaces. */
export function normaliseKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export type SexCode = 'male' | 'female' | 'gelding';

/** Map a raw sex value with ref/sex_mapping.csv plus the partner's overrides. */
export function mapSex(
  value: string | null,
  mapping: Record<string, string>,
  overrides: Record<string, string> = {},
): SexCode | null {
  if (value == null) return null;
  const k = normaliseKey(value);
  return (overrides[k] ?? mapping[k] ?? null) as SexCode | null;
}
