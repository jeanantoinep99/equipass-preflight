# Equipass partner pre-flight check

A partner checks a sample export against Equipass rules **before** sending it. Everything runs in the browser:
the file is never uploaded, stored or sent.

- Drop a CSV (comma, semicolon, tab; UTF-8, UTF-16 or Windows-1252) or an `.xlsx`
- Columns are mapped to the contract automatically by header synonyms; any column can be remapped by hand
- Checks: UELN (3 + 3 + 9), microchip (`iso_15_digit`, `legacy_10_char`, `corrupted_export`), birth dates and 1 January
  placeholders, sex codes, required columns, duplicate UELN / chip / rows inside the file
- Readiness score, an issue table with counts, row numbers and fix instructions, and a copyable report with
  **counts and row numbers only** (no names, identifiers or values)

Status: **v0.1 sample**, to adjust with the team before the Swiss Equestrian pilot.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests, Alpenglow acceptance tests, 16,000-row timing
npm run build      # dist/index.html: one self-contained file
```

`dist/index.html` is the whole app (code, fonts and logo inlined). It can be hosted anywhere, sent as a file,
or opened from disk.

## How "no data leaves the browser" is enforced

1. The build inlines everything into one HTML file: no scripts, fonts or images are loaded from elsewhere.
2. A Content-Security-Policy (`connect-src 'none'`, `default-src 'none'`, in `index.html` and again as a header in
   `vercel.json`) makes the browser refuse any fetch, XHR, WebSocket, beacon, image or font request.
3. No analytics, no cookies, no storage.

To check it yourself: open DevTools → Network, reload, drop a file. Only the page itself appears.

## Where the rules come from

```text
contracts/*.yaml                    one per partner: fields, header synonyms, required, checks, date formats
ref/quality_issue_catalogue.csv     copy of equipass-data-pipeline/dbt/seeds/quality_issue_catalogue.csv
ref/proposed_issues.csv             codes the validator needs that dbt does not report yet
ref/sex_mapping.csv                 raw sex value -> male / female / gelding
        │  npm run rules  (scripts/compile-rules.ts)
        ▼
src/generated/rules.json            what the app reads
```

- **Issue codes, severities and fix texts** come from the dbt seed, so a partner sees the same wording as in their
  quality report. Refresh the copy with `npm run sync-dbt -- ../equipass-data-pipeline` (add `--check` in CI to fail on drift).
- **Proposed codes** (`birth_date_invalid`, `sex_unmapped`, `ueln_duplicate`, …) are marked *Proposed* in the UI.
  When one is added to the dbt seed, the compiler refuses to build until it is removed from `ref/proposed_issues.csv`.
- **Cleaning logic** in `src/lib/cleaning.ts` is a line-by-line port of `dbt/macros/cleaning.sql`
  (`clean_text`, `clean_ueln`, `is_valid_ueln`, `clean_chip`, `chip_format`, `parse_date`), tested in
  `tests/cleaning.test.ts` against what PostgreSQL returns.
- **XLSX cells** are read the way `scripts/load_raw.py` (`cell_to_text`) lands them: whole numbers stay whole,
  numbers ≥ 1e15 are written like Python `repr` (`1.00100007240101e+22`) so Excel damage stays visible, date
  cells become ISO.

The `contracts/` folder is a stand-in for the data-contracts tool (tool 2). When that exists, point
`compile-rules.ts` at it.

## Known gaps / to decide

- **Parity test with dbt** (same file → same counts as `source_quality_issues`): not automated yet. Needs a small
  script in the pipeline repo that loads a fixture with `load_raw.py`, runs `dbt build`, and compares counts with
  `npm test` output.
- dbt does not yet report everything checked here: per-row sex values, unparseable dates (dbt would *fail* on
  `30/02/2015`), DD.MM.YYYY dates (Swiss and German contracts accept them; the UI says so), in-file UELN/chip duplicates.
- `load_raw.py` reads CSV with a comma only and UTF-8 only; partners' semicolon / Windows-1252 files pass here but
  would not load there.
- Old `.xls` files are refused (ask for `.xlsx` or CSV). SheetJS could add `.xls`/`.ods`; the official build is only
  on `cdn.sheetjs.com` and the npm `xlsx` package is outdated with known CVEs, so this uses a small reader on `fflate`.
- Languages: English only. Strings are in `src/main.ts` and `src/lib/report.ts`; DE / FR / ES to follow once decided.
- Readiness weights (`contracts/_default.yaml` → `readiness`) are a first guess.

## Deploy on Cloudflare

The project is a Cloudflare **Worker with static assets** (`wrangler.jsonc` serves `dist/`).

1. dash.cloudflare.com → **Workers & Pages → Create → Import a repository**, pick this repository
   (authorise the Cloudflare GitHub app for this repository only).
2. Settings:
   - Root directory: *(empty, the repository root)*
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
   - Build variable: `NODE_VERSION` = `22`
3. Deploy. Every push to `main` redeploys.
4. Later: **Settings → Domains & Routes** → add e.g. `preflight.equipass.org`.

Security headers come from `public/_headers` (copied into `dist/`). `vercel.json` holds the same headers if the
app is ever moved to Vercel. On any other static host, upload `dist/index.html`: the no-network policy is inside it.

## Layout

```text
contracts/          partner contracts (YAML)
ref/                seeds: issue catalogue copy, proposed issues, sex mapping
design/             Equipass design system: tokens.json, bundle.css, logos (copied unchanged)
scripts/            compile-rules, build-tokens-css, sync-dbt, make-fixtures
src/lib/            cleaning (dbt port), xlsx reader, parse, mapping, validate, report
src/main.ts         the page
tests/              unit + acceptance tests, fictional fixtures (never commit real partner files)
```
