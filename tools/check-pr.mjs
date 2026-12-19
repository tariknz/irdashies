import { conventionalTitle } from './conventional-title.mjs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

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

function isScreenshotLine(line) {
  const source =
    /^!\[[^\]]*\]\((https:\/\/[^ )]+)\)/.exec(line)?.[1] ??
    /^<img\b[^>]*?\ssrc=["'](https:\/\/[^"']+)["'][^>]*>/i.exec(line)?.[1];
  return /^https:\/\/(?:github\.com\/user-attachments\/assets\/[\w-]+|user-images\.githubusercontent\.com\/[\w./-]+)$/.test(
    source ?? ''
  );
}

function hasScreenshot(section) {
  // The format job runs before dependency installation. Only scan for the
  // Markdown constructs that can hide a standalone attachment.
  let fence = '';
  let inComment = false;
  let inParagraph = false;
  for (const line of section.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
      continue;
    }
    if (!inComment) {
      // Indented code cannot interrupt a caption paragraph. A continuation
      // can still open a comment that hides the following screenshot.
      if (!inParagraph && /^(?: {4}| {0,3}\t)/.test(line)) continue;
      if (marker && (marker[1][0] === '~' || !marker[2].includes('`'))) {
        fence = marker[1];
        inParagraph = false;
        continue;
      }
    }

    // Only paired backtick runs in a caption can hide a comment opener.
    const tokens = [...line.matchAll(/`+|<!--|--!?>/g)];
    const lastRun = new Map(tokens.map((match) => [match[0], match.index]));
    let ticks = '';
    let visible = '';
    let start = 0;
    for (const { 0: token, index } of tokens) {
      if (inComment) {
        if (token === '-->' || token === '--!>') {
          inComment = false;
          start = index + token.length;
        }
      } else if (ticks) {
        if (token === ticks) ticks = '';
      } else if (token === '<!--') {
        visible += line.slice(start, index);
        inComment = true;
      } else if (
        token[0] === '`' &&
        line[index - 1] !== '\\' &&
        lastRun.get(token) > index
      ) {
        ticks = token;
      }
    }
    if (!inComment) visible += line.slice(start);
    const content = visible.replace(/^[ \t]+/, '');
    if (isScreenshotLine(content)) return true;
    // Headings and horizontal rules end a paragraph without a blank line.
    const heading = /^#{1,6}(?:[ \t]|$)|^(?:=+|-+)[ \t]*$/.test(content);
    const rule = /^(?:\*{3,}|_{3,}|-{3,})$/.test(content.replace(/[ \t]/g, ''));
    inParagraph = content.length > 0 && !heading && !rule;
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
