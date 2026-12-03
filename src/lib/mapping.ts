import { normaliseKey } from './cleaning';
import type { Contract } from './rules';

/** field key -> column index, or null when the field has no column */
export type Mapping = Record<string, number | null>;
export type MappingSource = Record<string, 'auto' | 'manual' | 'none'>;

/**
 * Automatic mapping by header synonyms. Comparison ignores case, accents and punctuation
 * ("Código ejemplar" = "codigo_ejemplar" = "CODIGO EJEMPLAR"). Each column is used once,
 * fields are matched in contract order.
 */
export function autoMap(headers: string[], contract: Contract): Mapping {
  const norm = headers.map((h) => normaliseKey(h));
  const used = new Set<number>();
  const mapping: Mapping = {};
  for (const f of contract.fields) {
    const candidates = new Set([f.key, f.label, ...f.synonyms].map((s) => normaliseKey(s)));
    const idx = norm.findIndex((h, i) => !used.has(i) && h !== '' && candidates.has(h));
    mapping[f.key] = idx >= 0 ? idx : null;
    if (idx >= 0) used.add(idx);
  }
  return mapping;
}
