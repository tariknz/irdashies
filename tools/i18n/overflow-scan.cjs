/**
 * Finds texts that no longer fit once translated.
 *
 *   npm run build-storybook
 *   npm run i18n:overflow -- --story=widgets/weather --lang=en-XA,de
 *
 * Opens the widget and Settings stories of the built Storybook in hidden
 * Electron windows, in each language and in English, and lists the
 * texts that exceed their box and the table columns that grew. What English
 * exceeds too is left out: a long driver name is cut off in every language.
 * Also lists text keys on screen, where a `t()` is missing.
 *
 *   --story=<text,...>  only stories whose title, name or id contains one
 *   --lang=<code,...>   only these languages (default: all, with the pseudo one)
 *   --max=<n>           stop after n stories
 *   --windows=<n>       windows at the same time (default 3)
 *   --minutes=<n>       give up after n minutes (default 30)
 *   --json=<file>       also write the findings as JSON
 *
 * Exits with 0 when everything fits, 1 with findings, and 2 when a story
 * failed or the scan could not finish.
 */

/* eslint-disable @typescript-eslint/no-require-imports --
 * An Electron main script, so CommonJS, like build-lmu-sprite.cjs.
 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, session } = require('electron');

const ROOT = path.resolve(__dirname, '../../storybook-static');
const STORY_TIMEOUT_MS = 20_000;
/** Time for a story to lay out after it has rendered. */
const SETTLE_MS = 250;
/** The smallest supported Settings window; widgets get a full HD screen. */
const SETTINGS_SIZE = [808, 656];
const WIDGET_SIZE = [1920, 1080];

const OPTIONS = ['story', 'lang', 'max', 'windows', 'minutes', 'json'];
/** A mistyped option would otherwise start a scan of everything. */
function checkOptions() {
  const unknown = process.argv
    .slice(2)
    .find(
      (argument) => !OPTIONS.some((name) => argument.startsWith(`--${name}=`))
    );
  if (unknown)
    throw new Error(
      `Unknown option ${unknown}. Use --name=value with: ${OPTIONS.join(', ')}`
    );
}

const option = (name) =>
  process.argv
    .find((argument) => argument.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const list = (name) => option(name)?.split(',').filter(Boolean);
const count = (name, fallback) => {
  const value = Number(option(name) ?? fallback);
  if (!(value > 0)) throw new Error(`--${name} must be a number above 0`);
  return value;
};

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/** Serves the built Storybook on a free port of this computer only. */
function serve() {
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = path.join(ROOT, decodeURIComponent(pathname));
    if (!file.startsWith(ROOT + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    fs.readFile(file, (error, content) => {
      if (error) response.writeHead(404).end();
      else
        response
          .writeHead(200, {
            'Content-Type':
              MIME[path.extname(file)] ?? 'application/octet-stream',
          })
          .end(content);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** Runs in the page. The boxes and columns of the story as it is now. */
function measure() {
  const overflows = {};
  const pathOf = (element) => {
    const steps = [];
    for (let at = element; at.parentElement; at = at.parentElement)
      steps.unshift([...at.parentElement.children].indexOf(at));
    return steps.join('.');
  };
  for (const element of document.body.querySelectorAll('*')) {
    if (element.closest('.sb-wrapper, .sb-preparing-story, svg, script, style'))
      continue;
    const nodes = [...element.childNodes].filter(
      (node) => node.nodeType === Node.TEXT_NODE && node.data.trim()
    );
    if (!nodes.length || !element.checkVisibility({ visibilityProperty: true }))
      continue;
    const range = document.createRange();
    range.setStartBefore(nodes[0]);
    range.setEndAfter(nodes[nodes.length - 1]);
    // Where the text is, including any part that is cut off.
    const text = range.getBoundingClientRect();
    const slack = parseFloat(getComputedStyle(element).fontSize) / 2;
    let isBox = true;
    for (let at = element; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.display === 'inline' || style.display === 'contents') continue;
      const box = at.getBoundingClientRect();
      // Text for screen readers only is hidden in a one-pixel box.
      if (box.width <= 1 && box.height <= 1) break;
      const cuts = (overflow) => overflow === 'hidden' || overflow === 'clip';
      const wide =
        (isBox || cuts(style.overflowX)) &&
        Math.max(text.right - box.right, box.left - text.left) > 1;
      // Tight line heights put a letter's box outside the line; not half of it.
      const tall =
        (isBox || cuts(style.overflowY)) &&
        Math.max(text.bottom - box.bottom, box.top - text.top) > slack;
      if (wide || tall) {
        overflows[pathOf(element)] = {
          problem: `${wide ? 'wider' : 'taller'} than its box${cuts(style.overflowX) ? ', cut off' : ''}`,
          text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 60),
          element: `${element.tagName.toLowerCase()}.${[...element.classList].slice(0, 4).join('.')}`,
          by: Math.ceil(
            wide
              ? Math.max(text.right - box.right, box.left - text.left)
              : Math.max(text.bottom - box.bottom, box.top - text.top)
          ),
        };
        break;
      }
      // The rest of a scrolling box can be reached.
      if (/auto|scroll/.test(style.overflowX + style.overflowY)) break;
      isBox = false;
    }
  }
  const tables = [...document.querySelectorAll('table')].filter(
    (table) => !table.closest('.sb-wrapper, .sb-preparing-story')
  );
  const columns = tables.map((table) => {
    const rows = [...table.rows];
    const widest = rows.reduce(
      (most, row) => (row.cells.length > most.cells.length ? row : most),
      rows[0] ?? { cells: [] }
    );
    return [...widest.cells].map((cell) => ({
      width: cell.getBoundingClientRect().width,
      text: cell.textContent.trim().slice(0, 60),
    }));
  });
  const keyLike = [...document.querySelectorAll('#storybook-root *')]
    .flatMap(({ childNodes, title, ariaLabel, placeholder }) => [
      ...[...childNodes]
        .filter(({ nodeType }) => nodeType === Node.TEXT_NODE)
        .map(({ data }) => data.trim()),
      title,
      ariaLabel,
      placeholder,
    ])
    .filter((text) => /^[a-z][\w-]*(\.[\w-]+)+$/.test(text));
  return { overflows, columns, keyLike: [...new Set(keyLike)] };
}

/** Every key of the English files. */
function readKeys() {
  const folder = path.resolve(__dirname, '../../src/locales/en');
  return new Set(
    fs
      .readdirSync(folder, { recursive: true })
      .filter((file) => file.endsWith('.json'))
      .flatMap((file) =>
        Object.keys(
          JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'))
        )
      )
  );
}
const TEXT_KEYS = readKeys();

/** Runs in the page. Resolves once the story has rendered, or failed to. */
function whenRendered(language) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const channel = window.__STORYBOOK_ADDONS_CHANNEL__;
    const isShown = () => document.body.classList.contains('sb-show-main');
    const failed = () =>
      document.body.classList.contains('sb-show-errordisplay') &&
      reject(
        new Error(
          document.querySelector('#error-message')?.textContent.slice(0, 200) ||
            'The story failed'
        )
      );
    const done = () => document.fonts.ready.then(() => resolve());
    if (language) {
      channel.once('storyRendered', done);
      channel.emit('updateGlobals', { globals: { language } });
    }
    const poll = () => {
      if (failed() !== false) return;
      if (!language && isShown()) return void done();
      if (Date.now() - started > 15_000) reject(new Error('Not rendered'));
      else setTimeout(poll, 50);
    };
    poll();
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ends a step that hangs, and leaves no timer behind. */
async function within(ms, promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function scanStory(window, origin, story, languages) {
  const run = (fn, ...args) =>
    window.webContents.executeJavaScript(
      `(${fn})(${args.map((value) => JSON.stringify(value)).join(',')})`
    );
  window.setContentSize(
    ...(/settings/i.test(story.title + story.importPath)
      ? SETTINGS_SIZE
      : WIDGET_SIZE)
  );
  await window.loadURL(
    `${origin}/iframe.html?viewMode=story&id=${encodeURIComponent(story.id)}`
  );
  await run(whenRendered);
  await wait(SETTLE_MS);
  const measureIn = async (language) => {
    await run(whenRendered, language);
    await wait(SETTLE_MS);
    return run(measure);
  };
  const first = await run(measure);
  const translated = [];
  for (const language of languages)
    translated.push([language, await measureIn(language)]);
  // English again: a late font or changing demo data also moves the layout,
  // and must not count as a difference between languages.
  const last = await measureIn('en');
  const findings = last.keyLike
    .filter((text) => TEXT_KEYS.has(text))
    .map((text) => ({
      story: story.id,
      language: 'en',
      problem: 'shows a key instead of its text',
      text,
    }));
  for (const [language, { overflows, columns }] of translated) {
    const at = { story: story.id, language };
    for (const [key, overflow] of Object.entries(overflows))
      if (!first.overflows[key] && !last.overflows[key])
        findings.push({ ...at, ...overflow });
    columns.forEach((table, tableIndex) =>
      table.forEach(({ width, text }, index) => {
        const before = Math.max(
          ...[first, last].map(
            ({ columns }) => columns[tableIndex]?.[index]?.width ?? 0
          )
        );
        if (before > 0 && width - before > 1)
          findings.push({
            ...at,
            problem: `table column ${index + 1} wider than in English`,
            text,
            element: `table ${tableIndex + 1}`,
            by: Math.ceil(width - before),
          });
      })
    );
  }
  return findings;
}

async function scan(server) {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const wanted = list('story')?.map((text) => text.toLowerCase());
  const index = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'index.json'), 'utf8')
  );
  const stories = Object.values(index.entries)
    .filter(({ type }) => type === 'story')
    .filter(({ title, name, id, importPath }) =>
      wanted
        ? wanted.some((text) =>
            `${title}/${name} ${id}`.toLowerCase().includes(text)
          )
        : importPath.includes('src/frontend/components/')
    )
    .slice(0, option('max') ? count('max') : undefined);
  if (!stories.length) throw new Error('No story matches');

  // Overlay fonts come from Google; nothing else has a place in a scan.
  const network = session.fromPartition('overflow-scan');
  network.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    ({ url }, callback) =>
      callback({
        cancel:
          !url.startsWith(origin) &&
          !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url),
      })
  );
  const openWindow = () => {
    const window = new BrowserWindow({
      show: false,
      useContentSize: true,
      webPreferences: { session: network, backgroundThrottling: false },
    });
    window.webContents.setAudioMuted(true);
    return window;
  };

  const findings = [];
  const failures = [];
  let languages = list('lang');
  const next = stories.values();
  let done = 0;
  const worker = async () => {
    let window = openWindow();
    for (const story of next) {
      try {
        const budget = STORY_TIMEOUT_MS * (2 + (languages?.length ?? 3));
        findings.push(
          ...(await within(budget, scanStory(window, origin, story, languages)))
        );
      } catch (error) {
        failures.push({ story: story.id, error: error.message });
        // A hung or crashed page must not spoil the stories after it.
        window.destroy();
        window = openWindow();
      }
      done++;
      if (done % 25 === 0) console.log(`${done} of ${stories.length} stories`);
    }
    window.destroy();
  };

  // The languages Storybook was built with, unless some were named.
  const probe = openWindow();
  await probe.loadURL(
    `${origin}/iframe.html?viewMode=story&id=${encodeURIComponent(stories[0].id)}`
  );
  const built = await within(
    STORY_TIMEOUT_MS,
    probe.webContents.executeJavaScript(
      `(${whenRendered})().catch(() => {}).then(() => window.__STORYBOOK_LANGUAGES__)`
    )
  );
  probe.destroy();
  if (!built) throw new Error('This Storybook has no languages; rebuild it');
  const unknown = languages?.filter((language) => !built.includes(language));
  if (unknown?.length)
    throw new Error(`Not built: ${unknown}. Available: ${built}`);
  languages = (languages ?? built).filter((language) => language !== 'en');

  console.log(`${stories.length} stories in ${languages.join(', ')}`);
  await Promise.all(Array.from({ length: count('windows', 3) }, worker));
  return { stories: stories.length, languages, findings, failures };
}

function report({ stories, languages, findings, failures }) {
  findings.sort((a, b) =>
    `${a.story} ${a.language}`.localeCompare(`${b.story} ${b.language}`)
  );
  let heading;
  for (const { story, language, problem, by, text, element } of findings) {
    if (heading !== `${story} ${language}`)
      console.log(`\n${(heading = `${story} ${language}`)}`);
    console.log(
      `  ${problem}${by ? ` by ${by}px` : ''}: "${text}"${element ? ` (${element})` : ''}`
    );
  }
  for (const { story, error } of failures)
    console.log(`\nFailed: ${story}: ${error}`);
  console.log(
    `\n${findings.length} findings, ${failures.length} failed, in ${stories} stories and ${languages.length} languages`
  );
  const file = option('json');
  if (file) fs.writeFileSync(file, JSON.stringify({ findings, failures }));
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'irdashies-overflow-'));
app.setPath('userData', userData);
app.disableHardwareAcceleration();
// Closing a finished story's window must not end the scan.
app.on('window-all-closed', () => undefined);

async function main() {
  await app.whenReady();
  let server;
  try {
    checkOptions();
    if (!fs.existsSync(path.join(ROOT, 'index.json')))
      throw new Error('Run `npm run build-storybook` first');
    server = await serve();
    const result = await within(count('minutes', 30) * 60_000, scan(server));
    report(result);
    return result.failures.length ? 2 : result.findings.length ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    return 2;
  } finally {
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
    server?.closeAllConnections();
    server?.close();
  }
}

process.on('exit', () => {
  try {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // Windows can still hold a file; the system's temp cleanup takes it.
  }
});
void main().then((code) => app.exit(code));
