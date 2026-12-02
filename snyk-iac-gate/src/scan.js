'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { annotation, setOutput } = require('./lib/github');

/** snyk exit codes: 0 clean, 1 issues found, 2 CLI/auth/config failure, 3 no supported files. */
function interpretExit(code) {
  if (code === 0 || code === 1) return 'results';
  if (code === 3) return 'no-files';
  return 'error';
}

function parsePaths(input) {
  const paths = String(input || '.').split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
  const bad = paths.find((p) => p.startsWith('-'));
  if (bad) throw new Error(`Invalid path '${bad}': paths must not start with '-'.`);
  return paths.length ? paths : ['.'];
}

function main(env = process.env) {
  // Unique per invocation: the action may run several times in one job.
  const out = path.join(env.RUNNER_TEMP || require('node:os').tmpdir(), `snyk-iac-results-${require('node:crypto').randomUUID()}.json`);
  if (!env.SNYK_TOKEN) {
    throw new Error('SNYK_TOKEN is empty. Secrets are not passed to workflows triggered by pull requests from forks, and the secret must be available to this repository.');
  }

  const paths = parsePaths(env.INPUT_PATH);
  const args = ['iac', 'test', ...paths, `--json-file-output=${out}`];
  if (env.INPUT_ORG) args.push(`--org=${env.INPUT_ORG}`);
  if (env.INPUT_ARGS) args.push(...env.INPUT_ARGS.split(/\s+/).filter(Boolean));
  const childEnv = { ...env };
  if (env.INPUT_SNYK_API) childEnv.SNYK_API = env.INPUT_SNYK_API;

  // No shell: arguments are passed as an array and can't be interpreted.
  const { status, error } = spawnSync('snyk', args, { stdio: 'inherit', env: childEnv });
  if (error) throw new Error(`Could not run the snyk CLI: ${error.message}`);

  const kind = interpretExit(status);
  if (kind === 'results' && !(fs.existsSync(out) && fs.statSync(out).size > 0)) {
    throw new Error(`snyk exited ${status} but wrote no JSON results.`);
  }
  if (kind === 'error') {
    throw new Error(`snyk iac test failed with exit code ${status} (not a policy result). Check the token, region and arguments.`);
  }
  if (kind === 'no-files') console.log(annotation('notice', `No supported IaC files found in: ${paths.join(' ')}`, { title: 'Snyk IaC' }));
  setOutput('results-file', kind === 'results' ? out : '');
}

if (require.main === module) {
  try { main(); } catch (err) { console.log(annotation('error', err.message, { title: 'Snyk IaC' })); process.exit(2); }
}
module.exports = { interpretExit, parsePaths, main };
