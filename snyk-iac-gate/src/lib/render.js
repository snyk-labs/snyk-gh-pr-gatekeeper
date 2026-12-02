'use strict';
const { bySeverity } = require('./gate');

const ICONS = { critical: '🟣', high: '🔴', medium: '🟠', low: '🟡' };

// Plain text in a table cell. Brackets are escaped so untrusted text can't form links or images,
// and `|` becomes an entity so it can never split a cell (no backslash-escape subtleties).
const esc = (s) =>
  String(s)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\|/g, '&#124;')
    .replace(/[[\]]/g, '\\$&')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

// Untrusted text (file names, resource keys) as an inline code span. The fence is longer than any
// backtick run inside, so nothing can break out of the span. `|` is swapped for a lookalike
// because entities and backslash escapes aren't reliable inside code spans in table cells.
function code(s, max = 200) {
  const text = clip(String(s).replace(/[\u0000-\u001f\u007f]/g, ' '), max).replace(/\|/g, '¦');
  const longest = Math.max(0, ...(text.match(/`+/g) || []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(text) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function link(text, url) {
  const label = esc(clip(String(text), 200));
  if (!url.startsWith('https://') || url.length > 300) return label;
  const safeUrl = url.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
  return `[${label}](${safeUrl})`;
}

function row(i) {
  const where = `${code(i.file)}${i.line > 0 ? `:${i.line}` : ''}`;
  return (
    `| ${ICONS[i.severity] || '⚪'} ${esc(i.severity).toUpperCase()} | ${link(i.title, i.doc)} ` +
    `| ${code(i.type, 100)}<br>${code(i.path)} | ${where} | ${esc(clip(i.resolve, 180))} |`
  );
}

function table(items, cap, runUrl) {
  if (cap <= 0) return `_${items.length} item(s) not shown. See the [full log](${runUrl})._`;
  const rows = [...items].sort(bySeverity).slice(0, cap).map(row).join('\n');
  const more = items.length > cap ? `\n\n_…and ${items.length - cap} more not shown. See the [full log](${runUrl})._` : '';
  return `| Severity | Issue | Resource | Location | Suggested fix |\n|---|---|---|---|---|\n${rows}${more}`;
}

function errorTable(errors, cap, runUrl) {
  if (cap <= 0) return `_${errors.length} file(s) not shown. See the [full log](${runUrl})._`;
  const rows = errors.slice(0, cap).map((e) => `| ${code(e.path)} | ${esc(clip(e.error, 200))} |`).join('\n');
  const more = errors.length > cap ? `\n\n_…and ${errors.length - cap} more not shown. See the [full log](${runUrl})._` : '';
  return `| File | Error |\n|---|---|\n${rows}${more}`;
}

const PLUGINS =
  '💻 Catch issues earlier using the plugins for ' +
  '[VS Code](https://marketplace.visualstudio.com/items?itemName=snyk-security.snyk-vulnerability-scanner), ' +
  '[JetBrains IDEs](https://plugins.jetbrains.com/plugin/10972-snyk-security), ' +
  '[AWS Cloud9](https://docs.snyk.io/ide-tools/aws-cloud9-snyk-security-plugin) and ' +
  '[Eclipse](https://docs.snyk.io/ide-tools/eclipse-plugin).';

/**
 * Renders the Snyk-style PR comment / job summary.
 * @param {ReturnType<import('./gate').evaluate>} ev
 * @param {{threshold: {name: string, value: number}, marker: string, status: 'scanned'|'no-files', runUrl: string, cap: number,
 *          errors?: {path: string, error: string}[], failOnErrors?: boolean}} o
 */
function render(ev, { threshold, marker, status, runUrl, cap, errors = [], failOnErrors = true }) {
  const footer = `\n[Workflow run](${runUrl})\n\n${PLUGINS}\n`;
  if (status === 'no-files') {
    return `${marker}\n### Snyk checks have passed. No Infrastructure as Code files were found.\n${footer}`;
  }

  const total = ev.open.length;
  const errorsFail = failOnErrors && errors.length > 0;
  const failed = ev.gating.length > 0 || errorsFail;
  const found = total === 0 ? 'No issues have been found so far.' : `${plural(total, 'issue')} ${total === 1 ? 'has' : 'have'} been found so far.`;
  const unscanned = errors.length ? ` ${plural(errors.length, 'file')} could not be scanned.` : '';
  let heading;
  if (failed) heading = `Snyk checks have failed. ${found}${unscanned}`;
  else if (total === 0 || threshold.name === 'none') heading = `Snyk checks have passed. ${found}${unscanned}`;
  else heading = `Snyk checks have passed. ${plural(total, 'issue')} below the ${threshold.name} threshold ${total === 1 ? 'was' : 'were'} found.${unscanned}`;

  const c = ev.counts;
  let out = `${marker}\n### ${heading}\n\n`;
  out += `| Status | Scanner | Critical | High | Medium | Low | Total (${total}) |\n|---|---|---|---|---|---|---|\n`;
  out += `| ${failed ? '❌' : '✅'} | Infrastructure as Code | ${c.critical} | ${c.high} | ${c.medium} | ${c.low} | ${plural(total, 'issue')} |\n\n`;
  out += threshold.name === 'none' ? '_Report only: not gating on severity._\n' : `_Blocking severity: **${threshold.name}** and above._\n`;
  if (errors.length) {
    out += `\n#### Files that could not be scanned${errorsFail ? ' (blocking)' : ''}\n\n${errorTable(errors, cap, runUrl)}\n`;
  }
  if (ev.gating.length > 0) out += `\n#### Blocking issues\n\n${table(ev.gating, cap, runUrl)}\n`;
  if (ev.below.length) {
    out += `\n<details><summary>Issues below the threshold (${ev.below.length})</summary>\n\n${table(ev.below, cap, runUrl)}\n\n</details>\n`;
  }
  if (ev.ignored > 0) out += `\n_${ev.ignored} ignored issue(s) excluded (Snyk policy)._\n`;
  return out + footer;
}

// GitHub rejects comments over 65,536 characters (HTTP 422), which would silently drop the report.
const MAX_COMMENT_CHARS = 60000;

/** Renders with the largest row cap that keeps the output within `limit` characters. */
function renderWithin(ev, opts, limit = MAX_COMMENT_CHARS) {
  const caps = [opts.cap, 20, 10, 5, 0].filter((c, n, all) => c <= opts.cap && all.indexOf(c) === n);
  for (const cap of caps) {
    const out = render(ev, { ...opts, cap });
    if (out.length <= limit) return out;
  }
  return render(ev, { ...opts, cap: 0 }).slice(0, limit);
}

module.exports = { render, renderWithin, esc, code, MAX_COMMENT_CHARS };
