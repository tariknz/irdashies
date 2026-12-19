import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const golden = 'test-data/telemetry/ai-race-10min.golden.json';
const metadata = 'test-data/telemetry/ai-race-10min.json';
const watched = [
  /^tools\/(telemetry-replay\/|run-telemetry-replay\.|test-native-capture\.|verify-platform\.)/,
  /^test-data\/telemetry\//,
  /^(tools\/architecture-lint\.|eslint\.config\.|eslint-suppressions\.json$)/,
  /^(\.github\/(workflows|actions)\/|vitest\.(config|setup)\.|tsconfig\.json$)/,
  /^(tools\/signing\/|\.signpath\/|forge\.config\.)/,
  /^(tools\/(verification-summary|check-pr|conventional-title)\.|\.github\/pull_request_template\.md$)/,
];

// Keep PR-controlled names and values inside a single Markdown code span.
function code(value) {
  const text = String(value).replace(
    /[`\r\n\u2028\u2029]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
  );
  return '`' + (text.length > 100 ? text.slice(0, 100) + '…' : text) + '`';
}

function sample(items, limit = 4) {
  const omitted = items.length - limit;
  return (
    items.slice(0, limit).join(', ') +
    (omitted > 0 ? ` (+${omitted} more)` : '')
  );
}

function keys(a, b) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
}

function differences(a, b, path = '') {
  if (isDeepStrictEqual(a, b)) return [];
  if (
    a &&
    b &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    Array.isArray(a) === Array.isArray(b)
  ) {
    return keys(a, b).flatMap((key) =>
      differences(
        Object.hasOwn(a, key) ? a[key] : undefined,
        Object.hasOwn(b, key) ? b[key] : undefined,
        Array.isArray(a)
          ? `${path}[${key}]`
          : [path, key].filter(Boolean).join('.')
      )
    );
  }
  const format = (value) => {
    if (value === undefined) return 'absent';
    if (Array.isArray(value) && value.length > 6)
      return `array of ${value.length} items`;
    return code(JSON.stringify(value));
  };
  return [`${path ? code(path) + ' ' : ''}${format(a)} → ${format(b)}`];
}

function probeMap(probes) {
  const result = new Map();
  for (const probe of probes) {
    if (
      typeof probe.name !== 'string' ||
      result.has(probe.name) ||
      !probe.checkpoints ||
      typeof probe.checkpoints !== 'object' ||
      Array.isArray(probe.checkpoints)
    ) {
      throw new Error('Invalid or duplicate replay probe');
    }
    result.set(probe.name, probe);
  }
  return result;
}

function checkpointChanges(before, after) {
  const groups = { added: [], removed: [], changed: [] };
  for (const key of keys(before, after)) {
    if (!Object.hasOwn(before, key)) groups.added.push(code(key));
    else if (!Object.hasOwn(after, key)) groups.removed.push(code(key));
    else {
      const fields = differences(before[key], after[key]);
      if (fields.length)
        groups.changed.push(`${code(key)} (${sample(fields, 2)})`);
    }
  }
  return Object.entries(groups)
    .filter(([, points]) => points.length)
    .map(
      ([kind, points]) =>
        `${points.length} checkpoint${points.length === 1 ? '' : 's'} ${kind} — ${sample(points)}`
    );
}

function goldenChanges(before, after) {
  const { probes: oldProbes, ...oldMetadata } = before;
  const { probes: newProbes, ...newMetadata } = after;
  const previous = probeMap(oldProbes);
  const current = probeMap(newProbes);
  const lines = differences(oldMetadata, newMetadata).map(
    (change) => '- ' + change
  );
  const retained = [...previous.keys()].filter((name) => current.has(name));
  if (
    !isDeepStrictEqual(
      retained,
      [...current.keys()].filter((name) => previous.has(name))
    )
  ) {
    lines.push('- Probe order changed.');
  }
  for (const name of [
    ...new Set([...previous.keys(), ...current.keys()]),
  ].sort()) {
    const a = previous.get(name);
    const b = current.get(name);
    if (!a || !b) {
      const count = Object.keys((a ?? b).checkpoints).length;
      lines.push(
        `- **${a ? 'Removed' : 'Added'}** ${code(name)} (${count} checkpoints)`
      );
      continue;
    }
    const { checkpoints: oldPoints, ...oldFields } = a;
    const { checkpoints: newPoints, ...newFields } = b;
    const changes = [
      ...differences(oldFields, newFields),
      ...checkpointChanges(oldPoints, newPoints),
    ];
    if (changes.length) {
      lines.push(
        `- **${code(name)}**`,
        ...changes.map((change) => '  - ' + change)
      );
    }
  }
  return lines.length
    ? lines
    : ['Only formatting or object key order changed.'];
}

export function verificationSummary(files, readJson) {
  const paths = [...files.keys()].filter((path) =>
    watched.some((pattern) => pattern.test(path))
  );
  const sections = [];
  for (const path of [golden, metadata, 'package.json']) {
    const status = files.get(path);
    if (!status) continue;
    try {
      const empty = path === golden ? { probes: [] } : {};
      const a = status === 'A' ? empty : readJson('HEAD^1', path);
      const b = status === 'D' ? empty : readJson('HEAD', path);
      if (path === 'package.json') {
        const scripts = keys(a.scripts ?? {}, b.scripts ?? {}).filter(
          (name) =>
            /^(lint|test|verify|package|make|publish)(:|$)/.test(name) &&
            a.scripts?.[name] !== b.scripts?.[name]
        );
        if (scripts.length)
          sections.push(
            '### Changed package scripts',
            sample(scripts.map(code))
          );
      } else if (path === golden) {
        sections.push('### Curated telemetry golden', ...goldenChanges(a, b));
      } else {
        sections.push(
          '### Recording metadata',
          ...differences(a, b).map((change) => '- ' + change)
        );
      }
    } catch {
      sections.push(
        `**Could not compare ${code(path)}. Review the file diff manually.**`
      );
    }
  }
  if (!paths.length && !sections.length) return '';
  const statusLabels = {
    A: 'Added',
    D: 'Removed',
    M: 'Modified',
    T: 'Type changed',
  };
  const lines = [
    '## Verification changes',
    'Compare the checks with the PR base and verify that the intended behavior explains any new expectations.',
    '',
    ...paths
      .sort()
      .map((path) => `- ${statusLabels[files.get(path)]} ${code(path)}`),
    ...sections,
  ];
  // Leave room in the Actions step summary even for very large rewrites.
  const summary = lines.join('\n').replace(/\n### /g, '\n\n### ');
  return summary.length > 100_000
    ? summary.slice(0, summary.lastIndexOf('\n', 100_000)) +
        '\n\n**Summary truncated. Review the full diff.**\n'
    : summary + '\n';
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  // Keep both sides of moves, including files moved out of a watched directory.
  const entries = git(
    'diff',
    '--name-status',
    '-z',
    '--no-renames',
    'HEAD^1',
    'HEAD',
    '--'
  ).split('\0');
  const files = new Map();
  for (let i = 0; i < entries.length - 1; i += 2)
    files.set(entries[i + 1], entries[i]);
  const summary = verificationSummary(files, (ref, path) =>
    JSON.parse(git('show', `${ref}:${path}`))
  );
  if (summary && process.env.GITHUB_STEP_SUMMARY) {
    console.log(
      '::warning::Verification changes need human review. See the job summary.'
    );
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  } else {
    process.stdout.write(summary);
  }
}
