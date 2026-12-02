'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { annotation, setOutput } = require('../src/lib/github');
const { upsertComment } = require('../src/lib/comment');
const { interpretExit, parsePaths } = require('../src/scan');

test('annotation escapes data and properties exactly once', () => {
  assert.equal(
    annotation('error', '100%\nnext', { file: 'a:b,c.tf', line: 3, title: 'T: x' }),
    '::error file=a%3Ab%2Cc.tf,line=3,title=T%3A x::100%25%0Anext',
  );
  assert.equal(annotation('notice', 'hi'), '::notice::hi');
});

test('setOutput uses a delimiter, so newlines cannot inject outputs', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'out-')), 'o');
  setOutput('x', 'a\ninjected=1', f);
  const text = fs.readFileSync(f, 'utf8');
  assert.match(text, /^x<<ghadelim_[\w-]+\na\ninjected=1\nghadelim_[\w-]+\n$/);
});

test('interpretExit maps snyk exit codes', () => {
  assert.equal(interpretExit(0), 'results');
  assert.equal(interpretExit(1), 'results');
  assert.equal(interpretExit(3), 'no-files');
  assert.equal(interpretExit(2), 'error');
  assert.equal(interpretExit(null), 'error');
});

test('parsePaths splits lines, defaults to ".", rejects option-like paths', () => {
  assert.deepEqual(parsePaths('infra\r\n\n modules \n'), ['infra', 'modules']);
  assert.deepEqual(parsePaths(''), ['.']);
  assert.throws(() => parsePaths('--foo'), /must not start with/);
});

function fakeFetch(pages, { failOn } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url, body: init.body && JSON.parse(init.body) });
    if (failOn === method) return { ok: false, status: 403, json: async () => ({}) };
    if (method === 'GET') return { ok: true, status: 200, json: async () => pages[Number(new URL(url).searchParams.get('page')) - 1] || [] };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  fn.calls = calls;
  return fn;
}
const base = { apiUrl: 'https://api.github.com', token: 't', repo: 'o/r', pr: 7, body: 'NEW', marker: '<!-- m -->' };

test('upsertComment updates the bot comment, ignoring a human decoy with the marker', async () => {
  const f = fakeFetch([[{ id: 1, user: { type: 'User' }, body: '<!-- m -->' }, { id: 2, user: { type: 'Bot' }, body: 'old <!-- m -->' }]]);
  assert.deepEqual(await upsertComment({ ...base, fetch: f }), { action: 'updated' });
  const patch = f.calls.find((c) => c.method === 'PATCH');
  assert.match(patch.url, /issues\/comments\/2$/);
  assert.deepEqual(patch.body, { body: 'NEW' });
});

test('upsertComment creates when no bot comment has the marker', async () => {
  const f = fakeFetch([[{ id: 1, user: { type: 'User' }, body: '<!-- m -->' }]]);
  assert.deepEqual(await upsertComment({ ...base, fetch: f }), { action: 'created' });
  assert.match(f.calls.at(-1).url, /issues\/7\/comments$/);
});

test('upsertComment paginates until it finds the comment', async () => {
  const full = Array.from({ length: 100 }, (_, n) => ({ id: n + 10, user: { type: 'Bot' }, body: 'other' }));
  const f = fakeFetch([full, [{ id: 999, user: { type: 'Bot' }, body: '<!-- m -->' }]]);
  assert.deepEqual(await upsertComment({ ...base, fetch: f }), { action: 'updated' });
  assert.match(f.calls.find((c) => c.method === 'PATCH').url, /comments\/999$/);
});

test('upsertComment never throws: a 403 becomes a skip', async () => {
  const res = await upsertComment({ ...base, fetch: fakeFetch([[]], { failOn: 'POST' }) });
  assert.equal(res.action, 'skipped');
  assert.match(res.reason, /HTTP 403/);
});
