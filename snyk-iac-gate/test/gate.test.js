'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseThreshold, normalize, evaluate } = require('../src/lib/gate');

const results = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/results.json'), 'utf8'));

test('parseThreshold accepts severities and none, case-insensitively', () => {
  assert.deepEqual(parseThreshold('HIGH'), { name: 'high', value: 3 });
  assert.equal(parseThreshold('none').value, 99);
  assert.equal(parseThreshold(undefined).name, 'high');
});

test('parseThreshold rejects unknown values', () => {
  assert.throws(() => parseThreshold('severe'), /Invalid severity-threshold/);
});

test('normalize flattens real snyk output (array of targets)', () => {
  const issues = normalize(results);
  assert.equal(issues.length, 12);
  assert.ok(issues.every((i) => i.file && i.title && i.severity));
});

test('normalize also accepts a single target object and tolerates missing fields', () => {
  const issues = normalize({ infrastructureAsCodeIssues: [{ id: 'X-1', severity: 'high' }] });
  assert.deepEqual(issues[0], { file: 'unknown', title: 'X-1', severity: 'high', ignored: false, type: 'resource', path: '', line: -1, doc: '', resolve: '' });
  assert.deepEqual(normalize({ ok: true }), []);
});

test('evaluate gates at or above the threshold', () => {
  const issues = normalize(results);
  const ev = evaluate(issues, parseThreshold('high'));
  assert.equal(ev.gating.length, 2);
  assert.deepEqual(ev.counts, { critical: 1, high: 1, medium: 9, low: 1 });
  assert.equal(evaluate(issues, parseThreshold('critical')).gating.length, 1);
  assert.equal(evaluate(issues, parseThreshold('low')).gating.length, 12);
  assert.equal(evaluate(issues, parseThreshold('none')).gating.length, 0);
});

test('ignored issues never gate or count', () => {
  const issues = normalize({ infrastructureAsCodeIssues: [{ title: 'a', severity: 'critical', isIgnored: true }] });
  const ev = evaluate(issues, parseThreshold('low'));
  assert.equal(ev.gating.length, 0);
  assert.equal(ev.ignored, 1);
  assert.equal(ev.counts.critical, 0);
});
