'use strict';
const fs = require('node:fs');
const { upsertComment } = require('./lib/comment');
const { annotation } = require('./lib/github');

(async () => {
  const env = process.env;
  const res = await upsertComment({
    apiUrl: env.GITHUB_API_URL || 'https://api.github.com',
    token: env.GH_TOKEN,
    repo: env.REPO,
    pr: env.PR_NUMBER,
    body: fs.readFileSync(env.COMMENT_FILE, 'utf8'),
    marker: `<!-- ${env.COMMENT_TAG || 'snyk-iac-gate'} -->`,
  });
  if (res.action === 'skipped') {
    console.log(annotation('warning', `Could not publish the PR comment (${res.reason}). The token may lack pull-requests: write, or this is a fork PR. Results are in the job summary.`, { title: 'Snyk IaC comment' }));
  } else {
    console.log(`PR comment ${res.action}.`);
  }
})();
