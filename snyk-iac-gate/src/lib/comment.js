'use strict';

/**
 * Creates or updates the single "sticky" PR comment identified by a hidden marker.
 * Only comments authored by a bot are considered, so a user can't make us edit their comment.
 * Never throws: a missing permission (e.g. fork PRs) must not fail the gate.
 * @returns {Promise<{action: 'created'|'updated'|'skipped', reason?: string}>}
 */
async function upsertComment({ fetch = globalThis.fetch, apiUrl, token, repo, pr, body, marker }) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
  const base = `${apiUrl}/repos/${repo}/issues`;
  const call = async (method, url, payload) => {
    const res = await fetch(url, { method, headers, body: payload && JSON.stringify(payload) });
    if (!res.ok) throw new Error(`${method} ${url.replace(apiUrl, '')} -> HTTP ${res.status}`);
    return res.json();
  };

  try {
    let existing;
    for (let page = 1; !existing; page++) {
      const batch = await call('GET', `${base}/${pr}/comments?per_page=100&page=${page}`);
      existing = batch.find((c) => c.user?.type === 'Bot' && c.body?.includes(marker));
      if (batch.length < 100) break;
    }
    if (existing) {
      await call('PATCH', `${base}/comments/${existing.id}`, { body });
      return { action: 'updated' };
    }
    await call('POST', `${base}/${pr}/comments`, { body });
    return { action: 'created' };
  } catch (err) {
    return { action: 'skipped', reason: err.message };
  }
}

module.exports = { upsertComment };
