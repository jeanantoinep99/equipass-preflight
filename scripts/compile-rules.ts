/**
 * Compile the data contracts + reference seeds into src/generated/rules.json.
 *
 * Sources (one place each, so the validator and dbt cannot drift):
 *   ref/quality_issue_catalogue.csv           copy of equipass-data-pipeline/dbt/seeds/quality_issue_catalogue.csv
 *                                             (issue codes, severity and fix texts used by dbt; `npm run sync-dbt` refreshes it)
 *   ref/proposed_issues.csv                   codes the validator needs that dbt does not have yet
 *   ref/sex_mapping.csv                       raw sex value -> male / female / gelding
 *   contracts/*.yaml                          per-partner field contracts
 *
 * Run: npm run rules
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import YAML from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dbtCatalogue = join(root, 'ref/quality_issue_catalogue.csv');

type Row = Record<string, string>;
const readCsv = (path: string): Row[] =>
  Papa.parse<Row>(readFileSync(path, 'utf8'), { header: true, skipEmptyLines: true }).data;

const SEVERITIES = ['blocking', 'important', 'info'];

// ---- issues -------------------------------------------------------------
const issues: Record<string, unknown> = {};
for (const [path, origin] of [[dbtCatalogue, 'dbt'], [join(root, 'ref/proposed_issues.csv'), 'proposed']] as const) {
  for (const r of readCsv(path)) {
    if (issues[r.issue_code]) {
      if (origin === 'proposed') {
        throw new Error(`${r.issue_code} is now in the dbt catalogue: remove it from ref/proposed_issues.csv`);
      }
      continue;
    }
    if (!SEVERITIES.includes(r.severity)) throw new Error(`${r.issue_code}: unknown severity ${r.severity}`);
    issues[r.issue_code] = {
      severity: r.severity,
      title: r.issue_title,
      field_name: r.field_name,
      expected: r.expected,
      how_to_fix: r.how_to_fix,
      origin,
    };
  }
}

// ---- sex mapping --------------------------------------------------------
const sexMapping: Record<string, string> = {};
for (const r of readCsv(join(root, 'ref/sex_mapping.csv'))) {
  const key = r.raw_value.trim().toLowerCase();
  if (sexMapping[key] && sexMapping[key] !== r.sex_code) throw new Error(`sex value "${key}" maps to two codes`);
  sexMapping[key] = r.sex_code;
}

// ---- contracts ----------------------------------------------------------
type FieldSpec = {
  label?: string;
  synonyms?: string[];
  required?: boolean;
  personal?: boolean;
  checks?: string[];
  date_formats?: string[];
};
type ContractDoc = {
  contract: string;
  extends?: string;
  display_name: string;
  version: string;
  fields: Record<string, FieldSpec>;
  duplicates?: { fields: string[]; issue_code: string }[];
  readiness?: unknown;
  sex_overrides?: Record<string, string>;
};

const docs = new Map<string, ContractDoc>();
for (const f of readdirSync(join(root, 'contracts')).filter((f) => f.endsWith('.yaml'))) {
  const doc = YAML.parse(readFileSync(join(root, 'contracts', f), 'utf8')) as ContractDoc;
  docs.set(doc.contract, doc);
}

const KNOWN_CHECKS = ['required', 'ueln', 'ueln_optional', 'chip', 'date', 'sex', 'parent_missing', 'breeder_missing'];

function resolveContract(doc: ContractDoc): ContractDoc {
  if (!doc.extends) return doc;
  const base = docs.get(doc.extends);
  if (!base) throw new Error(`${doc.contract} extends unknown ${doc.extends}`);
  const parent = resolveContract(base);
  const fields: Record<string, FieldSpec> = {};
  for (const [k, v] of Object.entries(parent.fields)) fields[k] = { ...v };
  for (const [k, v] of Object.entries(doc.fields ?? {})) fields[k] = { ...(fields[k] ?? {}), ...v };
  return {
    ...parent,
    ...doc,
    fields,
    duplicates: doc.duplicates ?? parent.duplicates,
    readiness: doc.readiness ?? parent.readiness,
    sex_overrides: { ...(parent.sex_overrides ?? {}), ...(doc.sex_overrides ?? {}) },
  };
}

const contracts = [...docs.values()]
  .map(resolveContract)
  .sort((a, b) => (a.contract === '_default' ? -1 : b.contract === '_default' ? 1 : a.display_name.localeCompare(b.display_name)))
  .map((c) => {
    for (const d of c.duplicates ?? []) {
      if (!issues[d.issue_code]) throw new Error(`${c.contract}: unknown issue code ${d.issue_code}`);
    }
    return {
      contract: c.contract,
      display_name: c.display_name,
      version: c.version,
      fields: Object.entries(c.fields).map(([key, f]) => {
        for (const ch of f.checks ?? []) {
          if (!KNOWN_CHECKS.includes(ch)) throw new Error(`${c.contract}.${key}: unknown check ${ch}`);
        }
        return {
          key,
          label: f.label ?? key,
          synonyms: f.synonyms ?? [],
          required: !!f.required,
          personal: !!f.personal,
          checks: f.checks ?? [],
          date_formats: f.date_formats ?? ['iso', 'dmy_slash'],
        };
      }),
      duplicates: c.duplicates ?? [],
      readiness: c.readiness,
      sex_overrides: c.sex_overrides ?? {},
    };
  });

const out = {
  $comment: 'GENERATED by scripts/compile-rules.ts: do not edit. Edit contracts/*.yaml, ref/*.csv or dbt/seeds/quality_issue_catalogue.csv.',
  issues,
  sex_mapping: sexMapping,
  contracts,
};
mkdirSync(join(root, 'src/generated'), { recursive: true });
writeFileSync(join(root, 'src/generated/rules.json'), JSON.stringify(out, null, 2) + '\n');
console.log(
  `rules.json: ${Object.keys(issues).length} issue codes, ${Object.keys(sexMapping).length} sex values, ${contracts.length} contracts`,
);
