import { conventionalTitle } from './conventional-title.mjs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

function structure(body) {
  return body
    .replace(/\r/g, '')
    .split('\n')
    .filter((line) => /^(?:#{2,3} |<!--|- \[[ xX]\] )/.test(line))
    .map((line) => line.replace(/^- \[[xX]\] /, '- [ ] '));
}

function hasDescription(section = '') {
  let text = section.trimStart();
  while (text.startsWith('<!--')) {
    const end = text.indexOf('-->', 4);
    if (end === -1) return false;
    text = text.slice(end + 3).trimStart();
  }
  return text.length > 0;
}

export function checkPullRequest(title, body, template) {
  const errors = [];
  if (!conventionalTitle.test(title))
    errors.push('Use a conventional PR title.');
  const expected = structure(template);
  const actual = structure(body).filter((line) => expected.includes(line));
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    errors.push(
      'Preserve the headings, guidance and checklist from the PR template.'
    );
  const description = body
    .split(/^## Description\s*$/m)[1]
    ?.split(/^## Screenshots\s*$/m)[0];
  if (!hasDescription(description)) {
    errors.push('Describe the change in the Description section.');
  }
  const typeSection =
    /^## Type of Change[ \t]*\r?$([\s\S]*?)^## Checklist[ \t]*\r?$/m;
  const typeLabels = (markdown, pattern) =>
    Array.from(
      (markdown.match(typeSection)?.[1] ?? '').matchAll(pattern),
      (match) => match[1]
    );
  const allowedTypes = typeLabels(template, /^- \[ \] (.+)$/gm);
  const checkedTypes = typeLabels(body, /^- \[[xX]\] (.+)$/gm);
  if (!checkedTypes.some((label) => allowedTypes.includes(label)))
    errors.push('Select the applicable type of change.');
  return errors;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { pull_request: pr } = JSON.parse(
    await readFile(process.env.GITHUB_EVENT_PATH, 'utf8')
  );
  const template = await readFile(
    new URL('../.github/pull_request_template.md', import.meta.url),
    'utf8'
  );
  const errors = checkPullRequest(pr.title, pr.body ?? '', template);
  if (errors.length) {
    process.stderr.write(errors.join('\n') + '\n');
    process.exitCode = 1;
  }
}
