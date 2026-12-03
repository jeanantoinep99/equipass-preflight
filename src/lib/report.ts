/**
 * The copyable report: counts and row numbers only. No names, no identifiers, no values,
 * so it can be pasted into an email or a ticket without sharing personal or horse data.
 */
import { delimiterName, type ParsedFile } from './parse';
import type { Contract } from './rules';
import { formatRows, type ValidationResult } from './validate';

export function buildTextReport(file: ParsedFile, contract: Contract, result: ValidationResult, when = new Date()): string {
  const date = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const lines: string[] = [];
  lines.push(`Equipass pre-flight check · ${contract.display_name} contract v${contract.version} · ${date}`);
  const fmt =
    file.kind === 'xlsx'
      ? `Excel, sheet "${file.sheetName}"`
      : `CSV, ${delimiterName(file.delimiter)}-separated, ${file.encoding}`;
  lines.push(`File: ${file.rows.length.toLocaleString('en-GB')} rows · ${fmt}`);
  lines.push('');
  lines.push(`Readiness: ${result.score}/100 · ${result.ready ? 'READY to send' : 'NOT READY: fix the blocking issues first'}`);
  lines.push(
    `Rows: ${result.rowsClean} clean · ${result.rowsBlocking} blocking · ${result.rowsImportant} important · ${result.rowsInfo} info only`,
  );
  lines.push('');
  if (result.issues.length === 0) {
    lines.push('No issues found.');
  } else {
    lines.push('Issues (row numbers as shown in Excel, header = row 1):');
    for (const it of result.issues) {
      const where = it.scope === 'dataset' ? 'whole file' : `rows ${formatRows(it.occurrences.map((o) => o.row), 20)}`;
      lines.push(`- [${it.severity.toUpperCase()}] ${it.code} · ${it.title} · ${it.field} · ${it.count} ${it.count === 1 ? 'row' : 'rows'}${it.scope === 'dataset' ? ' affected' : ''} · ${where}`);
      lines.push(`  Fix: ${it.howToFix}`);
    }
  }
  if (result.parityNotes.length) {
    lines.push('');
    for (const n of result.parityNotes) lines.push(`Note: ${n}`);
  }
  lines.push('');
  lines.push('Checked in the browser; the file was not uploaded.');
  return lines.join('\n');
}
