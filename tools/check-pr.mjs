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
    if (!comment) return null;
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

// Inline code and comments need a matching closer in the same paragraph.
// Count delimiters once so unmatched openers stay literal without rescanning.
function paragraphHasScreenshot(lines) {
  const remaining = new Map();
  const delimiters = lines.map((line) =>
    Array.from(line.matchAll(/`+|<!--|--!?>/g), (match) => {
      const token = match[0] === '--!>' ? '-->' : match[0];
      remaining.set(token, (remaining.get(token) ?? 0) + 1);
      return { token, index: match.index, end: match.index + match[0].length };
    })
  );

  let hiddenBy = '';
  for (const [i, line] of lines.entries()) {
    if (!hiddenBy && isScreenshotLine(line.trimStart())) return true;
    for (const { token, index, end } of delimiters[i]) {
      remaining.set(token, remaining.get(token) - 1);
      if (hiddenBy) {
        if (token !== hiddenBy) continue;
        hiddenBy = '';
        if (token === '-->' && isScreenshotLine(line.slice(end).trimStart()))
          return true;
        continue;
      }
      if (token === '-->') continue;
      let start = index;
      while (start > 0 && line[start - 1] === '\\') start--;
      if ((index - start) % 2) continue;
      const closer = token === '<!--' ? '-->' : token;
      if (remaining.get(closer)) hiddenBy = closer;
    }
  }
  return false;
}

// Markdown tabs advance to the next multiple of four, including after a list marker.
function expandTabs(line) {
  let extra = 0;
  return line.replace(/\t/g, (_, index) => {
    const width = 4 - ((index + extra) % 4);
    extra += width - 1;
    return ' '.repeat(width);
  });
}

function hasScreenshot(section) {
  // Keep block boundaries separate from inline caption text. An indented
  // line continues a paragraph, but starts code after a blank line or block.
  let paragraph = [];
  let fence = '';
  const listColumns = [];
  let inComment = false;
  for (const raw of section.split(/\r?\n/)) {
    let line = expandTabs(raw);
    // A dedent can close the fenced item while staying inside its parent.
    if (listColumns.length && line.trim()) {
      const indent = line.length - line.trimStart().length;
      while (listColumns.at(-1) > indent) {
        listColumns.pop();
        fence = '';
      }
      line = line.slice(listColumns.at(-1) ?? 0);
    }
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close?.[1].startsWith(fence)) fence = '';
      continue;
    }
    if (!inComment && !paragraph.length && line.startsWith('    ')) continue;

    const list = /^ {0,3}(?:(?:[-+*]|\d{1,9}[.)]) +)+/.exec(line)?.[0] ?? '';
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.slice(list.length));
    const comment = inComment || /^ {0,3}<!--/.test(line);
    const opensFence =
      marker && (marker[1][0] === '~' || !marker[2].includes('`'));
    const heading = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:=+|-+)[ \t]*$)/.test(line);
    const rule = /^(?:\*{3,}|_{3,}|-{3,})$/.test(line.replace(/[ \t]/g, ''));
    if (!comment && !opensFence && !heading && !rule && line.trim()) {
      paragraph.push(line);
      continue;
    }

    if (paragraph.length && paragraphHasScreenshot(paragraph)) return true;
    paragraph = [];
    if (comment) {
      const end = /--!?>/.exec(line);
      inComment = !end;
      if (!end) continue;
      const visible = skipLeadingComments(
        line.slice(end.index + end[0].length)
      );
      // The first closer ends the Markdown block. If its suffix opens another
      // comment, Markdown escapes a later standalone closer as --&gt;.
      if (visible === null) return false;
      if (visible && isScreenshotLine(visible)) return true;
    } else if (opensFence) {
      fence = marker[1];
      const parent = listColumns.at(-1) ?? 0;
      for (const item of list.matchAll(/\S+ +/g)) {
        listColumns.push(parent + item.index + item[0].length);
      }
    }
  }
  return paragraphHasScreenshot(paragraph);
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
      'Attach GitHub screenshots under Before and After. Start each image on a new line outside code and comments. For new UI, enter "New UI." under Before. For nonvisual changes, leave Before empty and give the reason after "No visual change." under After.'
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
