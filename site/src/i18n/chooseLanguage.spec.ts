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
  open('/?lang=ja');
  expect(initialLanguage()).toBe('ja');
  open('/');
  expect(initialLanguage()).toBe('fr');
});

it.each(['?lang=xx', '?lang=', '?lang=../en', '?lang=%00'])(
  'ignores the unknown language in "%s"',
  (search) => {
    browser('es');
    open('/' + search);
    expect(initialLanguage()).toBe('es');
  }
);

it('ignores a saved language the site no longer has', () => {
  browser('es');
  localStorage.setItem('irdashies:language', 'tlh');
  expect(initialLanguage()).toBe('es');
});

it('does not save the language of a shared link', async () => {
  open('/?lang=de');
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

it('removes only ?lang= from the address, which the choice replaces', async () => {
  open('/?ref=forum&lang=ja#features');
  await chooseLanguage('de');
  expect(location.pathname + location.search + location.hash).toBe(
    '/?ref=forum#features'
  );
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
