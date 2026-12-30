import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  chooseLanguage,
  initialLanguage,
  startSiteLanguage,
} from './chooseLanguage';
import { siteLanguage } from './siteLanguage';

const browser = (...languages: string[]) =>
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
const open = (address: string) => history.replaceState(null, '', address);
const shown = () => siteLanguage.getSnapshot().language;

beforeEach(async () => {
  localStorage.clear();
  open('/');
  browser('en-US');
  await siteLanguage.setLanguage('en');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  open('/');
});

it.each([
  [['de-AT', 'en'], 'de'],
  [['nl', 'fr-CA', 'en'], 'fr'],
  [['en-GB', 'en'], 'en-GB'],
  [['pt'], 'pt-BR'],
  [['pt-PT'], 'pt-PT'],
  [['zh-Hans'], 'zh-CN'],
  // Written in other characters, so English reads better.
  [['zh-TW'], 'en'],
  [['nl', 'sv'], 'en'],
  [[], 'en'],
])('opens in the closest to the browser languages %j', (languages, code) => {
  browser(...languages);
  expect(initialLanguage()).toBe(code);
});

it('prefers the address, then the saved choice, then the browser', async () => {
  browser('de');
  expect(initialLanguage()).toBe('de');
  await chooseLanguage('fr');
  expect(initialLanguage()).toBe('fr');
  open('/ja/');
  expect(initialLanguage()).toBe('ja');
  open('/');
  expect(initialLanguage()).toBe('fr');
});

it.each(['/xx/', '/index.html', '/%00/', '//', '/?lang=de'])(
  'finds no language in "%s"',
  (address) => {
    browser('es');
    open(address === '//' ? location.origin + '//' : address);
    expect(initialLanguage()).toBe('es');
  }
);

it('ignores a saved language the site no longer has', () => {
  browser('es');
  localStorage.setItem('irdashies:language', 'tlh');
  expect(initialLanguage()).toBe('es');
});

it('does not save the language of a shared link', async () => {
  open('/de/');
  await startSiteLanguage();
  expect(shown()).toBe('de');
  expect(localStorage).toHaveLength(0);
});

it('works while the browser blocks storage', async () => {
  const blocked = () => {
    throw new DOMException('Blocked', 'SecurityError');
  };
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
  browser('es');
  expect(initialLanguage()).toBe('es');
  await chooseLanguage('de');
  expect(shown()).toBe('de');
});

const address = () => location.pathname + location.search + location.hash;

it.each([
  ['/', '/de/'],
  ['/?ref=forum#features', '/de/?ref=forum#features'],
  ['/pt-BR/#preview', '/pt-br/#preview'],
  ['/fr', '/fr/'],
  ['/en/index.html', '/en/'],
])('names the language in the address: %s becomes %s', async (from, to) => {
  browser('de');
  open(from);
  await startSiteLanguage();
  expect(address()).toBe(to);
});

it('changes only the language in the address on a choice', async () => {
  open('/ja/?ref=forum#features');
  const pages = history.length;
  await chooseLanguage('zh-CN');
  expect(address()).toBe('/zh-cn/?ref=forum#features');
  // Back leaves the site; it does not go through the languages.
  expect(history.length).toBe(pages);
});

it('keeps the chosen language when going back on the page', async () => {
  open('/en/');
  await startSiteLanguage();
  history.pushState(null, '', '#preview');
  await chooseLanguage('de');
  const back = new Promise((resolve) =>
    window.addEventListener('popstate', resolve, { once: true })
  );
  history.back();
  await back;
  expect(address()).toBe('/de/');
  expect(shown()).toBe('de');
});

it('describes the page in its language', async () => {
  const description = document.createElement('meta');
  description.name = 'description';
  document.head.append(description);
  await chooseLanguage('de');
  expect(document.documentElement.lang).toBe('de');
  expect(document.title).toBe('irDashies - Overlays für Simracing');
  expect(description.content).toMatch(/^Kostenlose Open-Source-Overlays/);
  description.remove();
});

it('takes the texts from the page when they are in it', async () => {
  const script = document.createElement('script');
  script.type = 'application/json';
  script.dataset.texts = 'de';
  script.text = '{"page.title":"Im Dokument"}';
  document.head.append(script);
  vi.resetModules();
  const fresh = await import('./siteLanguage');
  script.remove();
  await fresh.siteLanguage.setLanguage('de');
  expect(document.title).toBe('Im Dokument');
});

it('shows the last of two quick choices', async () => {
  await Promise.all([chooseLanguage('ru'), chooseLanguage('ko')]);
  expect(shown()).toBe('ko');
});

it('opens in English rather than wait for a slow file', async () => {
  vi.useFakeTimers();
  vi.spyOn(siteLanguage, 'setLanguage').mockReturnValue(
    new Promise(() => undefined)
  );
  const started = vi.fn();
  void startSiteLanguage().then(started);
  await vi.advanceTimersByTimeAsync(1900);
  expect(started).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(started).toHaveBeenCalledOnce();
});
