/**
 * Copy the issue catalogue from the dbt project so the validator uses the same codes, severities and fix texts.
 *
 *   npm run sync-dbt -- ../equipass-data-pipeline
 *
 * Fails (exit 1) when the copy is out of date and --check is passed: use that in CI once both repos are wired up.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const pipeline = resolve(args.find((a) => !a.startsWith('--')) ?? '../equipass-data-pipeline');
const src = join(pipeline, 'dbt/seeds/quality_issue_catalogue.csv');
const dst = join(root, 'ref/quality_issue_catalogue.csv');

if (!existsSync(src)) {
  console.error(`Not found: ${src}\nPass the path to your equipass-data-pipeline checkout.`);
  process.exit(1);
}
const a = readFileSync(src, 'utf8');
const b = existsSync(dst) ? readFileSync(dst, 'utf8') : '';
if (a === b) {
  console.log('ref/quality_issue_catalogue.csv is up to date with dbt.');
} else if (check) {
  console.error('ref/quality_issue_catalogue.csv differs from the dbt seed. Run npm run sync-dbt.');
  process.exit(1);
} else {
  writeFileSync(dst, a);
  console.log(`Copied ${src} -> ref/quality_issue_catalogue.csv. Run npm run rules.`);
}
