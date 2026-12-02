'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseThreshold, normalize, scanErrors, evaluate, bySeverity } = require('./lib/gate');
const { annotation, setOutput, appendSummary } = require('./lib/github');
const { render, renderWithin } = require('./lib/render');

const MAX_ANNOTATIONS = 10; // GitHub shows at most 10 error annotations per step
const COMMENT_ROWS = 40;
const SUMMARY_ROWS = 500;

/** @param {NodeJS.ProcessEnv} env  @param {(line: string) => void} log */
function main(env = process.env, log = console.log) {
  const threshold = parseThreshold(env.THRESHOLD);
  const failOnErrors = String(env.FAIL_ON_SCAN_ERRORS ?? 'true').toLowerCase() !== 'false';
  const resultsFile = env.RESULTS_FILE || '';
  const status = resultsFile ? 'scanned' : 'no-files';
  const raw = resultsFile ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : [];
  const issues = normalize(raw);
  const errors = resultsFile ? scanErrors(raw) : [];
  const ev = evaluate(issues, threshold);

  const opts = {
    threshold, status, errors, failOnErrors,
    marker: `<!-- ${env.COMMENT_TAG || 'snyk-iac-gate'} -->`,
    runUrl: env.RUN_URL || '',
  };
  // Unique per invocation: the action may run several times in one job (see comment-tag).
  const commentFile = path.join(env.RUNNER_TEMP || os.tmpdir(), `snyk-iac-comment-${crypto.randomUUID()}.md`);
  fs.writeFileSync(commentFile, renderWithin(ev, { ...opts, cap: COMMENT_ROWS }));
  appendSummary(render(ev, { ...opts, cap: SUMMARY_ROWS }), env.GITHUB_STEP_SUMMARY);

  const notices = [
    ...errors.map((e) => annotation('error', `Could not scan: ${e.error}`, { file: e.path, title: 'Snyk IaC: scan error' })),
    ...[...ev.gating].sort(bySeverity).map((i) => annotation('error', `${i.type} ${i.path}. ${i.resolve}`, {
      file: i.file,
      line: i.line > 0 ? i.line : undefined,
      title: `Snyk IaC (${i.severity}): ${i.title}`,
    })),
  ];
  notices.slice(0, MAX_ANNOTATIONS).forEach(log);

  const failed = ev.gating.length > 0 || (failOnErrors && errors.length > 0);
  const result = status === 'no-files' ? 'no-files' : failed ? 'fail' : 'pass';
  const out = (name, value) => setOutput(name, value, env.GITHUB_OUTPUT);
  out('result', result);
  out('gating-count', ev.gating.length);
  out('scan-errors', errors.length);
  for (const [sev, n] of Object.entries(ev.counts)) out(sev, n);
  out('comment-file', commentFile);
  log(`Snyk IaC result: ${result} (${ev.gating.length} issue(s) at or above '${threshold.name}', ${errors.length} unscanned file(s))`);
  return { result, commentFile, ev, errors };
}

if (require.main === module) {
  try { main(); } catch (err) { console.log(annotation('error', err.message, { title: 'Snyk IaC' })); process.exit(2); }
}
module.exports = { main };
