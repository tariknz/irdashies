import { conventionalTitle } from './conventional-title.mjs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { parseFragment } from 'parse5';

function structure(body) {
  return body
    .replace(/\r/g, '')
    .replace(/^(## Performance\n)\s*<!--.*?--!?>/m, '$1')
    .split('\n')
    .filter((line) => /^(?:#{2,3} |<!--|- \[[ xX]\] )/.test(line))
    .map((line) => line.replace(/^- \[[xX]\] /, '- [ ] '));
}

function skipLeadingComments(section = '') {
  let text = section.trimStart();
  while (text.startsWith('<!--')) {
    const comment = /^<!--[\s\S]*?--!?>/.exec(text);
    if (!comment) return '';
    text = text.slice(comment[0].length).trimStart();
  }
  return text;
}

function hasPerformanceEvidence(body) {
  const section = body
    .split(/^## Performance\s*$/m)[1]
    ?.split(/^## Screenshots\s*$/m)[0];
  const evidence = (section ?? '').replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
  if (/https:\/\/\S+/.test(evidence)) return true;
  const pair =
    /\b\d+(?:\.\d+)?(?:[ \t]*[%a-z/]+)?[ \t]*(?:→|->|\bto\b|\bvs\.?|\|)[ \t]*[-+]?\d/i;
  if (pair.test(evidence)) return true;
  const parts = evidence.split(
    /\b(before|base(?:line)?|after|candidate)\b(?=(?:\*\*)?[ \t]*(?:[:=|]|[-+]?\d))/i
  );
  let hasBaseline = false;
  for (let i = 1; i < parts.length; i += 2) {
    const label = parts[i];
    const [value] = parts[i + 1].split(/[\r\n]|[.!?](?=\s|$)/, 1);
    if (
      !/\b\d/.test(value) ||
      /\b(?:pending|tbd|unavailable|not measured)\b/i.test(value)
    )
      continue;
    if (/^(before|base|baseline)$/i.test(label)) hasBaseline = true;
    else if (hasBaseline) return true;
  }
  return false;
}

const attachmentUrl =
  /^https:\/\/(?:github\.com\/user-attachments\/assets\/[\w-]+|user-images\.githubusercontent\.com\/[\w./-]+)$/;

function hasScreenshot(section) {
  // Preserve pasted <img> tags for inspection only. The HTML is never
  // displayed or executed. CommonMark only recognises the standard closer.
  const html = micromark(section.replaceAll('--!>', '-->'), {
    allowDangerousHtml: true,
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });
  const pending = [parseFragment(html)];
  while (pending.length) {
    const node = pending.pop();
    if (node.tagName === 'img') {
      const src = node.attrs.find((attr) => attr.name === 'src')?.value;
      if (src && attachmentUrl.test(src)) return true;
    }
    if (node.childNodes) pending.push(...node.childNodes);
  }
  return false;
}

function hasScreenshotEvidence(body) {
  const sections =
    /^### Before[ \t]*\r?$([\s\S]*?)^### After[ \t]*\r?$([\s\S]*?)^## Type of Change[ \t]*\r?$/m.exec(
      body
    );
  if (!sections) return false;
  const before = skipLeadingComments(sections[1]);
  const after = skipLeadingComments(sections[2]);
  const reason = /^No visual change\.\s+([\s\S]*)$/i.exec(after)?.[1];
  if (!before && skipLeadingComments(reason)) return true;
  return (
    (hasScreenshot(sections[1]) || /^New UI\.\s*$/i.test(before)) &&
    hasScreenshot(sections[2])
  );
}

export function checkPullRequest(
  title,
  body,
  template,
  { draft = false } = {}
) {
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
    ?.split(/^## Performance\s*$/m)[0];
  if (!skipLeadingComments(description)) {
    errors.push('Describe the change in the Description section.');
  }
  if (!draft && !hasScreenshotEvidence(body))
    errors.push(
      'Attach GitHub screenshots under Before and After. For new UI, enter "New UI." under Before. For nonvisual changes, leave Before empty and give the reason after "No visual change." under After.'
    );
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
  const claimsImprovement =
    /^perf[(:!]/.test(title) ||
    checkedTypes.includes('Performance improvement');
  if (!draft && claimsImprovement && !hasPerformanceEvidence(body))
    errors.push(
      'Under Performance, link a report or give a relevant before/after measurement, such as renders per lap before 120, after 40.'
    );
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
  const errors = checkPullRequest(pr.title, pr.body ?? '', template, {
    draft: pr.draft,
  });
  if (errors.length) {
    process.stderr.write(errors.join('\n') + '\n');
    process.exitCode = 1;
  }
}
