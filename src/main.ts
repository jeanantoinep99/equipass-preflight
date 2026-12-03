import '@fontsource/geist/latin-400.css';
import '@fontsource/geist/latin-600.css';
import '@fontsource/geist-mono/latin-400.css';
import '@fontsource/geist-mono/latin-600.css';
import './generated/tokens.css';
import '../design/bundle.css';
import './styles.css';

import logotype from './ui/equipass-logotype-deepblue.svg?raw';
import sampleCsv from '../tests/fixtures/alpenglow_sample.csv?raw';

import { autoMap, type Mapping, type MappingSource } from './lib/mapping';
import { delimiterName, parseCsvText, parseFile, type ParsedFile } from './lib/parse';
import { buildTextReport } from './lib/report';
import { rules, type Contract, type Severity } from './lib/rules';
import { formatRows, validate, type IssueResult, type ValidationResult } from './lib/validate';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const n = (x: number) => x.toLocaleString('en-GB');
const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const icon = {
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
};
const svg = (name: keyof typeof icon) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon[name]}</svg>`;

const SEV_LABEL: Record<Severity, string> = { blocking: 'Blocking', important: 'Important', info: 'Info' };
const SEV_TAG: Record<Severity, string> = { blocking: 'eq-tag--error', important: 'eq-tag--warning', info: 'eq-tag--info' };

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------
interface State {
  contract: Contract;
  file: ParsedFile | null;
  mapping: Mapping;
  mappingSource: MappingSource;
  result: ValidationResult | null;
  filter: Severity | 'all';
  error: string | null;
}
const state: State = {
  contract: rules.contracts[0],
  file: null,
  mapping: {},
  mappingSource: {},
  result: null,
  filter: 'all',
  error: null,
};

// ---------------------------------------------------------------------------
// shell
// ---------------------------------------------------------------------------
$('#app').innerHTML = `
  <header class="topbar">
    <span class="topbar__logo" role="img" aria-label="equipass">${logotype.replace('<svg ', '<svg height="24" ')}</span>
    <span class="topbar__product">Partner pre-flight check</span>
    <span class="topbar__right"><span class="eq-tag eq-tag--success">${svg('lock')}Your file never leaves this browser</span></span>
  </header>
  <section class="hero">
    <div class="hero__inner">
      <p class="overline">Before you send an export</p>
      <h1 class="display">Check your horse export against Equipass rules</h1>
      <p class="lede">Drop a sample of your export to see what Equipass will accept, what it will reject, and how to fix it. The check runs on your computer: nothing is uploaded, stored or sent.</p>
    </div>
  </section>
  <main class="main">
    <section class="setup" aria-label="Choose a contract and a file">
      <div class="stack">
        <div class="eq-field">
          <label class="eq-label" for="contract">Partner contract</label>
          <select id="contract" class="eq-select">${rules.contracts
            .map((c) => `<option value="${esc(c.contract)}">${esc(c.display_name)}</option>`)
            .join('')}</select>
          <span class="eq-message" id="contract-meta"></span>
        </div>
        <div class="eq-alert eq-alert--info" role="note">${svg('info')}<div class="eq-alert__body"><strong class="eq-alert__title">What is checked</strong>UELN and microchip format, birth dates and 1 January placeholders, sex codes, required columns and duplicates inside the file.</div></div>
      </div>
      <div class="stack stack--sm">
        <div class="drop" id="drop" tabindex="0" role="button" aria-describedby="drop-hint">
          <span class="drop__icon">${svg('upload')}</span>
          <span class="drop__title">Drop a CSV or Excel (.xlsx) file here</span>
          <span class="drop__hint" id="drop-hint">or click to choose a file. Comma or semicolon separated, any common encoding.</span>
          <span class="drop__actions">
            <button type="button" class="eq-btn eq-btn--sm" id="pick">${svg('file')}Choose file</button>
            <button type="button" class="eq-btn eq-btn--sm eq-btn--outline" id="sample">Try a sample file</button>
          </span>
        </div>
        <input type="file" id="file" class="sr-only" accept=".csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
        <div id="error"></div>
      </div>
    </section>
    <div id="results" class="stack" style="gap: var(--space-8)"></div>
  </main>
  <footer class="footer"><div class="footer__inner">
    <span>equipass · Partner pre-flight check · rules from the Equipass data contracts and issue catalogue</span>
    <span>No data leaves this page · contact@equipass.org</span>
  </div></footer>
`;

const contractSelect = $<HTMLSelectElement>('#contract');
const fileInput = $<HTMLInputElement>('#file');
const drop = $('#drop');

function renderContractMeta() {
  const c = state.contract;
  const req = c.fields.filter((f) => f.required).map((f) => f.label);
  $('#contract-meta').textContent = `v${c.version} · required: ${req.join(', ')}`;
}
renderContractMeta();

contractSelect.addEventListener('change', () => {
  state.contract = rules.contracts.find((c) => c.contract === contractSelect.value)!;
  renderContractMeta();
  if (state.file) {
    state.mapping = autoMap(state.file.headers, state.contract);
    state.mappingSource = sourceFor(state.mapping);
    run();
  }
});

$('#pick').addEventListener('click', (e) => {
  e.stopPropagation();
  fileInput.click();
});
$('#sample').addEventListener('click', (e) => {
  e.stopPropagation();
  load(parseCsvText(sampleCsv, 'alpenglow_sample.csv (fictional)', 'UTF-8'));
});
drop.addEventListener('click', () => fileInput.click());
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener('change', () => {
  if (fileInput.files?.[0]) handleFile(fileInput.files[0]);
  fileInput.value = '';
});
['dragenter', 'dragover'].forEach((t) =>
  drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.add('drop--over');
  }),
);
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('drop--over')));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = (e as DragEvent).dataTransfer?.files?.[0];
  if (f) handleFile(f);
});
// a file dropped outside the zone must not navigate away (that would leave the page with the file open)
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

async function handleFile(f: File) {
  state.error = null;
  try {
    load(await parseFile(f));
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
    state.file = null;
    state.result = null;
    renderError();
    $('#results').innerHTML = '';
  }
}

function sourceFor(m: Mapping): MappingSource {
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v == null ? 'none' : 'auto']));
}

function load(file: ParsedFile) {
  state.file = file;
  state.error = null;
  state.filter = 'all';
  state.mapping = autoMap(file.headers, state.contract);
  state.mappingSource = sourceFor(state.mapping);
  renderError();
  run();
  $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function run() {
  const f = state.file!;
  state.result = validate(f.headers, f.rows, f.rowNumbers, state.contract, state.mapping);
  renderResults();
}

function renderError() {
  $('#error').innerHTML = state.error
    ? `<div class="eq-alert eq-alert--error" role="alert">${svg('alert')}<div class="eq-alert__body"><strong class="eq-alert__title">The file could not be read</strong>${esc(state.error)}</div></div>`
    : '';
}

// ---------------------------------------------------------------------------
// results
// ---------------------------------------------------------------------------
function renderResults() {
  const f = state.file!;
  const r = state.result!;
  const c = state.contract;
  const fmt =
    f.kind === 'xlsx'
      ? `Excel · sheet <strong>${esc(f.sheetName)}</strong>`
      : `CSV · <strong>${esc(delimiterName(f.delimiter))}</strong>-separated · <strong>${esc(f.encoding)}</strong>`;

  const scoreTone = r.ready ? 'success' : r.rowsBlocking || r.issues.some((i) => i.severity === 'blocking') ? 'error' : 'warning';

  const counts: Record<Severity, number> = { blocking: 0, important: 0, info: 0 };
  for (const it of r.issues) counts[it.severity]++;

  $('#results').innerHTML = `
    <section class="stack" aria-labelledby="h-file">
      <div class="eq-section-header">
        <h2 class="eq-section-header__title" id="h-file">${esc(f.fileName)}</h2>
        <span class="eq-section-header__meta">Checked ${today()}</span>
        <span class="eq-section-header__action"><button type="button" class="eq-btn eq-btn--sm eq-btn--ghost" id="reset">${svg('reset')}Check another file</button></span>
      </div>
      <div class="filemeta">
        <span><strong>${n(f.rows.length)}</strong> rows</span>
        <span><strong>${n(f.headers.length)}</strong> columns</span>
        <span>${fmt}</span>
        <span>Contract <strong>${esc(c.display_name)}</strong> v${esc(c.version)}</span>
        <span>Checked in ${Math.max(1, Math.round(r.durationMs))} ms</span>
      </div>
      ${f.warnings.map((w) => alert('warning', 'About the file', w)).join('')}
    </section>

    <section class="stats" aria-label="Readiness">
      <div class="eq-stat eq-stat--score">
        <span class="eq-stat__label">Readiness score</span>
        <span class="eq-stat__value">${r.score}<span class="caption" style="font-size:1rem"> / 100</span></span>
        <div class="meter" role="img" aria-label="Readiness ${r.score} out of 100"><div class="meter__fill meter__fill--${scoreTone}" style="width:${r.score}%"></div></div>
        <span class="eq-stat__foot">${r.ready ? '<span class="eq-badge eq-badge--success">Ready to send</span>' : '<span class="eq-badge eq-badge--error">Not ready</span>'}</span>
      </div>
      ${stat('Clean rows', r.rowsClean, 'no issue at all')}
      ${stat('Blocking', r.rowsBlocking, 'rows Equipass will refuse')}
      ${stat('Important', r.rowsImportant, 'rows that load with gaps')}
      ${stat('Info only', r.rowsInfo, 'rows with minor gaps')}
    </section>

    ${
      r.ready
        ? alert('success', 'This file is ready to send', 'No blocking issue. Fix the remaining items if you can; they will appear in your quality report otherwise.', 'check')
        : alert(
            'error',
            'Fix the blocking issues before sending',
            `${counts.blocking} blocking issue type${counts.blocking === 1 ? '' : 's'} found. Rows with a blocking issue cannot be registered.`,
          )
    }
    ${r.parityNotes.map((p) => alert('info', 'Rule not yet in the Equipass pipeline', p)).join('')}

    <section class="stack" aria-labelledby="h-issues">
      <div class="eq-section-header">
        <h2 class="eq-section-header__title" id="h-issues">Issues</h2>
        <span class="eq-section-header__meta">${r.issues.length} type${r.issues.length === 1 ? '' : 's'} · row numbers as shown in Excel</span>
      </div>
      <div class="filters" role="group" aria-label="Filter by severity">
        ${chip('all', `All ${r.issues.length}`)}
        ${chip('blocking', `Blocking ${counts.blocking}`, 'error')}
        ${chip('important', `Important ${counts.important}`, 'warning')}
        ${chip('info', `Info ${counts.info}`, 'info')}
      </div>
      <div class="table-wrap" id="issues"></div>
    </section>

    <section class="stack" aria-labelledby="h-map">
      <div class="eq-section-header">
        <h2 class="eq-section-header__title" id="h-map">Column mapping</h2>
        <span class="eq-section-header__meta">Matched by header name; change any column below</span>
      </div>
      <div class="table-wrap" id="mapping"></div>
    </section>

    <section class="stack" aria-labelledby="h-report">
      <div class="eq-section-header">
        <h2 class="eq-section-header__title" id="h-report">Report to share</h2>
        <span class="eq-section-header__meta">Counts and row numbers only: no names, identifiers or values</span>
        <span class="eq-section-header__action"><button type="button" class="eq-btn eq-btn--sm" id="copy">${svg('copy')}Copy report</button></span>
      </div>
      <textarea class="report" id="report" readonly aria-label="Text report"></textarea>
    </section>
  `;

  renderIssues();
  renderMapping();
  $<HTMLTextAreaElement>('#report').value = buildTextReport(f, c, r);

  $('#reset').addEventListener('click', () => {
    state.file = null;
    state.result = null;
    $('#results').innerHTML = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  $('#copy').addEventListener('click', copyReport);
  document.querySelectorAll<HTMLButtonElement>('.filters .eq-chip').forEach((b) =>
    b.addEventListener('click', () => {
      state.filter = b.dataset.filter as State['filter'];
      document.querySelectorAll('.filters .eq-chip').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderIssues();
    }),
  );
}

function alert(tone: 'success' | 'warning' | 'error' | 'info', title: string, body: string, ic: keyof typeof icon = tone === 'info' ? 'info' : 'alert') {
  return `<div class="eq-alert eq-alert--${tone}" role="status">${svg(ic)}<div class="eq-alert__body"><strong class="eq-alert__title">${esc(title)}</strong>${esc(body)}</div></div>`;
}
function stat(label: string, value: number, foot: string) {
  return `<div class="eq-stat"><span class="eq-stat__label">${esc(label)}</span><span class="eq-stat__value">${n(value)}</span><span class="eq-stat__foot">${esc(foot)}</span></div>`;
}
function chip(filter: string, label: string, tone?: string) {
  return `<button type="button" class="eq-chip${tone ? ` eq-chip--${tone}` : ''}" data-filter="${filter}" aria-pressed="${state.filter === filter}">${esc(label)}</button>`;
}

function renderIssues() {
  const r = state.result!;
  const list = r.issues.filter((i) => state.filter === 'all' || i.severity === state.filter);
  if (!r.issues.length) {
    $('#issues').innerHTML = alert('success', 'No issues found', 'Every row passed every check in this contract.', 'check');
    return;
  }
  $('#issues').innerHTML = `
    <table class="eq-table">
      <thead><tr><th>Severity</th><th>Issue</th><th class="num">Rows</th><th>Where</th><th>How to fix</th></tr></thead>
      <tbody>${list.map(issueRow).join('')}</tbody>
      <caption>Codes match the Equipass issue catalogue. <em>Proposed</em> codes are checked here but not yet reported by the pipeline.</caption>
    </table>`;
}

function issueRow(it: IssueResult) {
  const rows = it.occurrences.map((o) => o.row);
  const where = it.scope === 'dataset' ? 'Whole file' : formatRows(rows);
  const samples = it.samples.length
    ? `<div class="cell-sub">Found: ${it.samples.map((s) => `<code>${esc(s)}</code>`).join(' ')}</div>`
    : '';
  const notes = it.notes.length ? `<div class="cell-sub">${it.notes.map(esc).join(' · ')}</div>` : '';
  return `<tr>
    <td><span class="eq-tag ${SEV_TAG[it.severity]}">${SEV_LABEL[it.severity]}</span></td>
    <td><div class="cell-title">${esc(it.title)}</div>
        <div class="cell-sub"><code>${esc(it.code)}</code> · ${esc(it.field)}${it.origin === 'proposed' ? ' · <span class="eq-tag eq-tag--ghost">Proposed</span>' : ''}</div>
        ${samples}${notes}</td>
    <td class="num">${n(it.count)}</td>
    <td class="cell-rows">${esc(where)}</td>
    <td class="cell-fix">${esc(it.howToFix)}<div class="cell-sub">Expected: ${esc(it.expected)}</div></td>
  </tr>`;
}

function renderMapping() {
  const f = state.file!;
  const c = state.contract;
  const firstValue = (col: number | null) => {
    if (col == null) return '';
    for (const row of f.rows) if ((row[col] ?? '').trim() !== '') return row[col].trim();
    return '';
  };
  $('#mapping').innerHTML = `
    <table class="eq-table">
      <thead><tr><th>Equipass field</th><th>Column in your file</th><th>Status</th><th>First value</th></tr></thead>
      <tbody>${c.fields
        .map((fd) => {
          const col = state.mapping[fd.key] ?? null;
          const src = state.mappingSource[fd.key];
          const status =
            col == null
              ? fd.required
                ? '<span class="eq-tag eq-tag--error">Not found · required</span>'
                : '<span class="eq-tag">Not found · optional</span>'
              : src === 'manual'
                ? '<span class="eq-tag eq-tag--active">Set by hand</span>'
                : '<span class="eq-tag eq-tag--success">Matched</span>';
          const opts = [`<option value="">(none)</option>`]
            .concat(f.headers.map((h, i) => `<option value="${i}"${i === col ? ' selected' : ''}>${esc(h || `(column ${i + 1}, no header)`)}</option>`))
            .join('');
          const sample = fd.personal ? '<span class="caption">hidden</span>' : col == null ? '' : `<code>${esc(firstValue(col))}</code>`;
          return `<tr${col == null && !fd.required ? ' class="is-dim"' : ''}>
            <td><div class="cell-title">${esc(fd.label)}</div><div class="cell-sub">${fd.required ? 'Required' : 'Optional'}</div></td>
            <td><select class="eq-select eq-select--sm" data-field="${esc(fd.key)}" aria-label="Column for ${esc(fd.label)}">${opts}</select></td>
            <td class="map-status">${status}</td>
            <td>${sample}</td>
          </tr>`;
        })
        .join('')}</tbody>
    </table>`;
  document.querySelectorAll<HTMLSelectElement>('#mapping select').forEach((s) =>
    s.addEventListener('change', () => {
      const key = s.dataset.field!;
      state.mapping[key] = s.value === '' ? null : Number(s.value);
      state.mappingSource[key] = s.value === '' ? 'none' : 'manual';
      run();
    }),
  );
}

async function copyReport() {
  const ta = $<HTMLTextAreaElement>('#report');
  const btn = $<HTMLButtonElement>('#copy');
  try {
    await navigator.clipboard.writeText(ta.value);
  } catch {
    ta.select();
    document.execCommand('copy');
  }
  btn.innerHTML = `${svg('check')}Copied`;
  setTimeout(() => (btn.innerHTML = `${svg('copy')}Copy report`), 2000);
}
