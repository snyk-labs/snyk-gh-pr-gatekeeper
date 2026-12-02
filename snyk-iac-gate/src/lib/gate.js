'use strict';

const RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const NONE = 99; // threshold "none": nothing can reach it
const rank = (severity) => RANK[severity] || 0;

/** @returns {{name: string, value: number}} */
function parseThreshold(input) {
  const name = String(input ?? 'high').trim().toLowerCase();
  if (name === 'none') return { name, value: NONE };
  if (RANK[name]) return { name, value: RANK[name] };
  throw new Error(`Invalid severity-threshold '${input}'. Use low, medium, high, critical or none.`);
}

/** Flattens `snyk iac test --json` output (object or array of targets) into one record per issue. */
function normalize(results) {
  const targets = Array.isArray(results) ? results : [results];
  const issues = [];
  for (const target of targets) {
    for (const i of (target && target.infrastructureAsCodeIssues) || []) {
      issues.push({
        file: target.targetFile || target.targetFilePath || target.projectName || 'unknown',
        title: i.title || i.id || 'Unknown issue',
        severity: i.severity || 'low',
        ignored: Boolean(i.isIgnored),
        type: i.subType || 'resource',
        path: (i.path || []).map(String).join('.'),
        line: Number.isInteger(i.lineNumber) ? i.lineNumber : -1,
        doc: i.documentation || '',
        resolve: i.resolve || '',
      });
    }
  }
  return issues;
}

/**
 * Targets the CLI could not scan (e.g. "failed to parse input"). The CLI still exits 1 for these
 * when other files have issues, so they must be surfaced here or a broken file would pass silently.
 * Note `ok: false` alone is not an error: it also means "issues were found".
 * @returns {{path: string, error: string}[]}
 */
function scanErrors(results) {
  const targets = Array.isArray(results) ? results : [results];
  return targets
    .filter((t) => t && t.error)
    .map((t) => ({
      path: String(t.path || t.targetFile || t.projectName || 'unknown'),
      error: typeof t.error === 'string' ? t.error : String(t.error.message || JSON.stringify(t.error)),
    }));
}

/** Splits non-ignored issues by the threshold and counts them per severity. */
function evaluate(issues, threshold) {
  const open = issues.filter((i) => !i.ignored);
  const gating = open.filter((i) => rank(i.severity) >= threshold.value);
  const below = open.filter((i) => rank(i.severity) < threshold.value);
  const count = (s) => open.filter((i) => i.severity === s).length;
  return {
    open,
    gating,
    below,
    ignored: issues.length - open.length,
    counts: { critical: count('critical'), high: count('high'), medium: count('medium'), low: count('low') },
  };
}

const bySeverity = (a, b) => rank(b.severity) - rank(a.severity) || a.file.localeCompare(b.file) || a.line - b.line;

module.exports = { parseThreshold, normalize, scanErrors, evaluate, rank, bySeverity };
