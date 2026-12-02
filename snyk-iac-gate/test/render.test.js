'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseThreshold, normalize, evaluate } = require('../src/lib/gate');
const { render, renderWithin, code, MAX_COMMENT_CHARS } = require('../src/lib/render');
const { scanErrors } = require('../src/lib/gate');

const issues = normalize(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/results.json'), 'utf8')));
const opts = (name, extra = {}) => ({ threshold: parseThreshold(name), marker: '<!-- t -->', status: 'scanned', runUrl: 'https://x/run', cap: 40, ...extra });
const md = (list, name, extra) => render(evaluate(list, parseThreshold(name)), opts(name, extra));

test('failed run: Snyk-style heading, summary row and blocking table', () => {
  const out = md(issues, 'high');
  assert.match(out, /^<!-- t -->\n### Snyk checks have failed\. 12 issues have been found so far\./);
  assert.match(out, /\| ❌ \| Infrastructure as Code \| 1 \| 1 \| 9 \| 1 \| 12 issues \|/);
  assert.match(out, /#### Blocking issues/);
  assert.match(out, /<details><summary>Issues below the threshold \(10\)/);
});

test('clean run passes with the "no issues" heading', () => {
  const out = md([], 'high');
  assert.match(out, /### Snyk checks have passed\. No issues have been found so far\./);
  assert.match(out, /\| ✅ \|/);
  assert.doesNotMatch(out, /Blocking issues/);
});

test('below-threshold-only run passes and lists issues collapsed', () => {
  const out = md(issues, 'none');
  assert.match(out, /Snyk checks have passed\. 12 issues have been found/);
  assert.match(out, /Report only/);
});

test('no-files status', () => {
  const out = render(evaluate([], parseThreshold('high')), opts('high', { status: 'no-files' }));
  assert.match(out, /No Infrastructure as Code files were found/);
});

test('table cells and links are escaped against markdown injection', () => {
  const evil = normalize({ infrastructureAsCodeIssues: [{
    title: 'bad | title <script> [x](y)', severity: 'high', subType: 'r|t', path: ['a|b'],
    documentation: 'https://snyk.io/a b)(c', resolve: 'line1\nline2 | pipe [l](https://evil.example)',
  }] });
  const row = md(evil, 'low').split('\n').find((l) => l.includes('HIGH'));
  assert.ok(!row.includes('<script>'));
  assert.match(row, /bad &#124; title &lt;script&gt; \\\[x\\\]\(y\)/);
  assert.match(row, /\(https:\/\/snyk\.io\/a%20b%29%28c\)/);
  assert.match(row, /line1 line2 &#124; pipe \\\[l\\\]\(https:\/\/evil\.example\)/);
  assert.equal(row.split(/(?<!\\)\|/).length, 7); // 5 columns, no stray cell separators
});

test('code(): backticks in untrusted names cannot break out of the code span', () => {
  assert.equal(code('plain'), '`plain`');
  assert.equal(code('a`b'), '``a`b``');
  assert.equal(code('a``b`'), '``` a``b` ```');
  assert.equal(code('`edge'), '`` `edge ``');
  assert.equal(code('x|y'), '`x¦y`');
  assert.equal(code('x'.repeat(500)).length, 200 + 1 + 2);
});

test('hostile file and resource names stay inside code spans and table cells', () => {
  const evil = normalize({ targetFile: 'a`[click](https://evil.example)`b|c\\.tf', infrastructureAsCodeIssues: [
    { title: 't', severity: 'high', subType: 'r`s', path: ['k`![i](https://evil.example/p.png)`', 'x\\'], lineNumber: 3 },
  ] });
  const row = md(evil, 'low').split('\n').find((l) => l.includes('HIGH'));
  assert.equal(row.split(/(?<!\\)\|/).length, 7);
  // Strip every code span (a run of N backticks closes at the next run of exactly N); what remains
  // is what a renderer would treat as live markdown, and must contain no link or image syntax.
  const live = row.replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, '');
  assert.doesNotMatch(live, /\]\(|!\[/);
});

test('non-https documentation links are not rendered as links', () => {
  const out = md(normalize({ infrastructureAsCodeIssues: [{ title: 't', severity: 'high', documentation: 'javascript:alert(1)' }] }), 'low');
  assert.doesNotMatch(out, /javascript:/);
});

test('row cap truncates with a pointer to the log', () => {
  const many = normalize({ infrastructureAsCodeIssues: Array.from({ length: 5 }, (_, n) => ({ title: `t${n}`, severity: 'high' })) });
  const out = md(many, 'high', { cap: 2 });
  assert.match(out, /…and 3 more not shown/);
});

test('worst severity is listed first', () => {
  const out = md(issues, 'low');
  assert.ok(out.indexOf('CRITICAL') < out.indexOf('HIGH'));
});

test('scan errors are listed and fail the run by default', () => {
  const errors = [{ path: 'infra/broken.tf', error: 'failed to parse input' }];
  const ev = evaluate(issues.filter((i) => i.severity === 'medium'), parseThreshold('high'));
  const out = render(ev, opts('high', { errors }));
  assert.match(out, /Snyk checks have failed\. 9 issues have been found so far\. 1 file could not be scanned\./);
  assert.match(out, /#### Files that could not be scanned \(blocking\)/);
  assert.match(out, /\| `infra\/broken\.tf` \| failed to parse input \|/);
  const lenient = render(ev, opts('high', { errors, failOnErrors: false }));
  assert.match(lenient, /Snyk checks have passed\./);
  assert.match(lenient, /#### Files that could not be scanned\n/);
});

test('scanErrors reads the real parse-error fixture; ok:false alone is not an error', () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/parse-error.json'), 'utf8'));
  const errs = scanErrors(fixture);
  assert.deepEqual(errs.map((e) => e.path), ['pe', 'pe/broken.tf']);
  assert.ok(errs.every((e) => e.error === 'failed to parse input'));
  assert.equal(fixture.filter((t) => t.ok === false).length, 3); // the 3rd has issues, not an error
});

test('renderWithin keeps the comment under the size limit however large the findings are', () => {
  const huge = normalize({ infrastructureAsCodeIssues: Array.from({ length: 400 }, (_, n) => ({
    title: '<'.repeat(500) + n, severity: n % 2 ? 'high' : 'medium', subType: 'S'.repeat(300), path: ['P'.repeat(900)],
    documentation: 'https://snyk.io/' + 'd'.repeat(250), resolve: '|'.repeat(900), lineNumber: n + 1,
  })), targetFile: 'F'.repeat(900) });
  const ev = evaluate(huge, parseThreshold('low'));
  const full = render(ev, opts('low', { cap: 40 }));
  assert.ok(full.length > 65536, `expected the uncapped render to overflow, got ${full.length}`);
  const fitted = renderWithin(ev, opts('low', { cap: 40 }));
  assert.ok(fitted.length <= MAX_COMMENT_CHARS);
  assert.match(fitted, /^<!-- t -->/);
  assert.match(fitted, /Snyk checks have failed/);
});
