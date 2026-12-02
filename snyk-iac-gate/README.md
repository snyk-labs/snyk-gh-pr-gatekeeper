# Snyk IaC Gate

A composite GitHub Action that runs `snyk iac test`, **fails the check when issues at or above a severity you choose are found**, and reports the results where reviewers will see them:

- a **sticky PR comment** (one comment, updated on every push) with a severity summary and a table of blocking issues
- **inline annotations** on the offending lines in the PR's *Files changed* tab
- a **job summary** with the full list
- a pass/fail **check** you can require in a branch ruleset

```
### Snyk checks have failed. 19 issues have been found so far.

| Status | Scanner | Critical | High | Medium | Low | Total (19) |
|---|---|---|---|---|---|---|
| ❌ | Infrastructure as Code | 1 | 1 | 16 | 1 | 19 issues |

_Blocking severity: **high** and above._
```

## Usage

```yaml
name: Snyk IaC
on:
  pull_request:

permissions:
  contents: read

concurrency:
  group: snyk-iac-${{ github.ref }}
  cancel-in-progress: true

jobs:
  snyk-iac:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write   # only needed for the PR comment
    steps:
      - uses: actions/checkout@v4
      - uses: snyk-labs/snyk-gh-pr-gatekeeper/snyk-iac-gate@main   # pin to a tag or SHA
        with:
          snyk-token: ${{ secrets.SNYK_TOKEN }}
          severity-threshold: high
          path: infra
```

A copy-paste version lives in [`examples/snyk-iac.yaml`](examples/snyk-iac.yaml). To make it block merges, require the job's check (`snyk-iac`) in a ruleset or branch protection rule.

## Inputs

| Input | Default | Description |
|---|---|---|
| `snyk-token` | required | Snyk API token. A service account token is best. |
| `severity-threshold` | `high` | Fail when a non-ignored issue is at or above this level: `low`, `medium`, `high`, `critical`, or `none` (report only, never fail). |
| `path` | `.` | Files or directories to scan, one per line. |
| `org` | token default | Snyk organization ID or slug (`--org`). |
| `snyk-api` | US default | Snyk API endpoint for other regions, e.g. `https://api.eu.snyk.io`. |
| `additional-args` | none | Extra `snyk iac test` arguments, split on whitespace, e.g. `--detection-depth=3 --var-file=prod.tfvars`. |
| `fail-on-scan-errors` | `true` | Fail when the CLI could not scan a file (for example a syntax error). Without this, a broken file passes unnoticed when other files have issues below the threshold. Set `false` for repos with templates the CLI can't parse. |
| `comment` | `true` | Post and keep updating the PR comment. |
| `comment-tag` | `snyk-iac-gate` | Hidden marker that identifies the comment. Use a different tag for each invocation if you scan several targets in one PR, or they overwrite each other. |
| `github-token` | `github.token` | Token used to post the comment. Use the default: the action only finds comments authored by a bot, so a personal token would create a new comment every run. |
| `setup-snyk` | `true` | Install the Snyk CLI. Set `false` if your runner already has it. |

## Outputs

| Output | Description |
|---|---|
| `result` | `pass`, `fail`, or `no-files` |
| `gating-count` | Issues at or above the threshold |
| `scan-errors` | Files the CLI could not scan |
| `critical`, `high`, `medium`, `low` | Counts of non-ignored issues per severity |
| `results-file` | Path to the raw JSON from the CLI (empty if no files were found) |

## Behavior

| Situation | Result |
|---|---|
| No issues, or all issues below the threshold | **Pass**; below-threshold issues are listed in a collapsed section |
| Any non-ignored issue at or above the threshold | **Fail** |
| Issues ignored through a `.snyk` policy | Excluded from counts and the gate |
| No supported IaC files in `path` | **Pass** with a notice (`result=no-files`) |
| A file the CLI cannot parse | **Fail** by default (`fail-on-scan-errors`), listed in the comment under "Files that could not be scanned". The CLI exits 1, not 2, for this when other files have issues, so the action reads the per-file `error` in the JSON |
| CLI or auth error (bad token, wrong region, bad arguments) | **Fail**: a broken scan never passes silently |
| Pull requests from forks | **Fail** with `SNYK_TOKEN is empty`: GitHub doesn't pass secrets to fork `pull_request` runs, so the scan can't authenticate. The read-only token also can't post the comment. Skip the job for forks (`if: github.event.pull_request.head.repo.full_name == github.repository`) or run it from a trusted context |
| Comment can't be posted (read-only token, missing permission) | Warning only; the gate and job summary still work |

Design notes:

- The CLI always scans at the lowest severity and the threshold is applied afterwards, so the report shows the full picture while only the issues you care about block the merge. `--severity-threshold` in `additional-args` would hide issues from the report, so avoid it.
- The comment and summary are published **before** the final step fails the job, so reviewers see why it failed.
- Inputs reach scripts through environment variables, never by interpolation into shell code, and issue text is escaped before it goes into markdown or workflow commands.
- GitHub shows at most 10 error annotations per step, so only the first 10 are annotated (scan errors first, then the most severe issues); the comment and summary list the rest.
- The comment is always rendered within GitHub's 65,536-character limit: if the tables are too large, rows are dropped (with a pointer to the log) until it fits. Untrusted text such as file names and resource keys is placed in code spans fenced longer than any backtick run inside, so it can't break out into links or images.
- Each invocation writes to uniquely named temp files, so the action can run several times in one job.
- The Snyk CLI setup action is pinned to a commit SHA, and the code has no runtime dependencies to audit.

## Layout

| Path | Purpose |
|---|---|
| [`action.yml`](action.yml) | Action definition (composite: installs the CLI, then runs the Node entrypoints) |
| [`src/scan.js`](src/scan.js) | Runs `snyk iac test` and maps CLI exit codes |
| [`src/report.js`](src/report.js) | Applies the threshold; writes outputs, summary, annotations |
| [`src/comment.js`](src/comment.js) | Creates or updates the sticky PR comment |
| [`src/lib/`](src/lib) | Pure, unit-tested logic: `gate` (parse and threshold), `render` (markdown), `github` (workflow commands), `comment` (API calls) |
| [`test/`](test) | Unit tests and a real `snyk iac test` JSON fixture |

## Development

The scripts use only Node built-ins (Node 20+), so there is no build step, bundle or `node_modules`.

```bash
cd snyk-iac-gate
npm test
```

CI runs the same tests on every change to this directory.
