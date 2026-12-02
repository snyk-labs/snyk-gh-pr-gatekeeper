'use strict';
const fs = require('node:fs');

// Workflow-command escaping: https://docs.github.com/actions/reference/workflow-commands-for-github-actions
const escapeData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (s) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

function annotation(level, message, props = {}) {
  const parts = Object.entries(props)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${escapeProperty(v)}`);
  return `::${level}${parts.length ? ' ' + parts.join(',') : ''}::${escapeData(message)}`;
}

/** Appends a step output using a random delimiter so values can never inject extra outputs. */
function setOutput(name, value, file = process.env.GITHUB_OUTPUT) {
  if (!file) return;
  const delim = `ghadelim_${require('node:crypto').randomUUID()}`;
  fs.appendFileSync(file, `${name}<<${delim}\n${value}\n${delim}\n`);
}

function appendSummary(markdown, file = process.env.GITHUB_STEP_SUMMARY) {
  if (file) fs.appendFileSync(file, markdown);
}

module.exports = { annotation, escapeData, escapeProperty, setOutput, appendSummary };
