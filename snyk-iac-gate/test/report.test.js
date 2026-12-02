'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('../src/report');
const { main: scan } = require('../src/scan');

const fx = (name) => path.join(__dirname, 'fixtures', name);

function run(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iacgate-'));
  const files = { GITHUB_OUTPUT: path.join(dir, 'out'), GITHUB_STEP_SUMMARY: path.join(dir, 'sum') };
  const lines = [];
  const res = main({ RUNNER_TEMP: dir, RUN_URL: 'https://x/run', THRESHOLD: 'high', ...files, ...extra }, (l) => lines.push(l));
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  const outputs = Object.fromEntries([...read(files.GITHUB_OUTPUT).matchAll(/^(\S+?)<<(\S+)\n([\s\S]*?)\n\2$/gm)].map((m) => [m[1], m[3]]));
  return { res, lines, outputs, summary: read(files.GITHUB_STEP_SUMMARY), comment: fs.readFileSync(res.commentFile, 'utf8'), dir };
}

test('end to end: failing run writes outputs, comment, summary and annotations', () => {
  const r = run({ RESULTS_FILE: fx('results.json') });
  assert.equal(r.outputs.result, 'fail');
  assert.equal(r.outputs['gating-count'], '2');
  assert.equal(r.outputs['scan-errors'], '0');
  assert.equal(r.outputs.critical, '1');
  assert.equal(r.outputs['comment-file'], r.res.commentFile);
  assert.match(r.comment, /Snyk checks have failed/);
  assert.match(r.summary, /Snyk checks have failed/);
  assert.equal(r.lines.filter((l) => l.startsWith('::error')).length, 2);
  assert.match(r.lines.at(-1), /result: fail/);
});

test('end to end: raising the threshold passes', () => {
  const r = run({ RESULTS_FILE: fx('results.json'), THRESHOLD: 'none' });
  assert.equal(r.outputs.result, 'pass');
  assert.equal(r.lines.filter((l) => l.startsWith('::error')).length, 0);
});

test('end to end: a file that fails to parse fails the gate even if every issue is below threshold', () => {
  // Real CLI output: the CLI exits 1 for this case, so the exit code alone does not reveal it.
  const r = run({ RESULTS_FILE: fx('parse-error.json'), THRESHOLD: 'critical' });
  assert.equal(r.outputs.result, 'fail');
  assert.equal(r.outputs['gating-count'], '0');
  assert.equal(r.outputs['scan-errors'], '2');
  assert.match(r.comment, /could not be scanned/);
  assert.ok(r.lines.some((l) => l.startsWith('::error file=pe/broken.tf,title=Snyk IaC%3A scan error::Could not scan: failed to parse input')));
});

test('end to end: fail-on-scan-errors=false reports but does not fail', () => {
  const r = run({ RESULTS_FILE: fx('parse-error.json'), THRESHOLD: 'critical', FAIL_ON_SCAN_ERRORS: 'false' });
  assert.equal(r.outputs.result, 'pass');
  assert.equal(r.outputs['scan-errors'], '2');
  assert.match(r.comment, /could not be scanned/);
});

test('end to end: no results file means no IaC files', () => {
  const r = run({ RESULTS_FILE: '' });
  assert.equal(r.outputs.result, 'no-files');
  assert.match(r.comment, /No Infrastructure as Code files were found/);
});

test('invalid threshold throws', () => {
  assert.throws(() => run({ RESULTS_FILE: fx('results.json'), THRESHOLD: 'bogus' }), /Invalid severity-threshold/);
});

test('two invocations in one job never share temp files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iacgate-'));
  const env = { RUNNER_TEMP: dir, RESULTS_FILE: fx('results.json'), GITHUB_OUTPUT: path.join(dir, 'o') };
  const a = main(env, () => {});
  const b = main(env, () => {});
  assert.notEqual(a.commentFile, b.commentFile);
  assert.ok(fs.existsSync(a.commentFile) && fs.existsSync(b.commentFile));
});

test('scan refuses to run without a token and says why (fork PRs)', () => {
  assert.throws(() => scan({ RUNNER_TEMP: os.tmpdir(), INPUT_PATH: '.' }), /SNYK_TOKEN is empty.*forks/);
});

test('end to end: the posted comment always fits within GitHub\'s comment size limit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iacgate-'));
  const file = path.join(dir, 'huge.json');
  fs.writeFileSync(file, JSON.stringify([{ targetFile: 'F'.repeat(900), infrastructureAsCodeIssues: Array.from({ length: 400 }, (_, n) => ({
    title: '<'.repeat(500) + n, severity: n % 2 ? 'high' : 'medium', subType: 'S'.repeat(300), path: ['P'.repeat(900)],
    documentation: 'https://snyk.io/' + 'd'.repeat(250), resolve: '|'.repeat(900), lineNumber: n + 1,
  })) }]));
  const r = run({ RESULTS_FILE: file, THRESHOLD: 'low', RUNNER_TEMP: dir });
  assert.ok(r.comment.length <= 60000, `comment is ${r.comment.length} chars`);
  assert.ok(r.summary.length > r.comment.length); // the job summary keeps more rows than the comment
  assert.equal(r.outputs.result, 'fail');
});
