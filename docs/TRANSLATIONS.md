# Translations

irDashies keeps its text in `src/locales/<language>/`. English in
`src/locales/en/` is the source; every other folder translates it. No code
lists the languages: a folder with a `language.json` appears in
**Settings > General > Language** after the next build.

## Add a language

1. Create `src/locales/<code>/language.json`. The code is a BCP 47 tag such as
   `it` or `pt-BR`, and `name` is what speakers call the language:

   ```json
   { "name": "Italiano" }
   ```

2. Copy the English files you want to translate into the folder, keeping their
   names (`common.json`, `settings.json`, `main.json`, `site.json`,
   `widgets/<id>.json`), and translate the values. Never change a key.
3. Check the files:

   ```sh
   npx vitest run tools/i18n
   ```

4. Look for text that no longer fits:

   ```sh
   npm run build-storybook
   npm run i18n:overflow -- --lang=<code>
   ```

A missing key shows in English, and so does a widget without a file, so a
language can be finished in several pull requests. The default font only has Latin
letters. For another script, such as Greek, add a font to
`src/frontend/i18n/fontStack.ts` and to `--font-script-fallback` in
`theme.css`; a test keeps the two equal.

### British English

`en-GB` is a variant of `en`, which is American English. Its files hold only the
texts that differ, such as "Tyre" for "Tire", "pit lane" for "pit road" and "pit
box" for "pit stall"; all others come from `en`, and a file without a difference
is left out. The catalogue test lists American words that have no British text
yet.

## Write a translation

- Use the words sim racers use. Terms such as DNF, ABS or stint stay English
  where drivers in that language say them in English.
- Keep `{{name}}` and tags such as `<1>` exactly as they are. You may move them
  within the sentence.
- Counts have a key for each plural form: `_one` and `_other` in English. Add
  the forms your language needs, such as `_few` and `_many` in Russian.
- Keys that end in `.short` sit in tight places. `src/locales/limits.json` has
  their maximum length; Chinese, Japanese and Korean characters count as two.
  Use an abbreviation drivers know, not a word cut off. If none fits, keep the
  English one.
- A label must never push out a lap time, gap, position or driver name.
- Some help texts quote a label, such as "All" or "gap". Use the same word in
  both.

## The website

irdashies.com shows the same languages. Its own texts are in `site.json`; its
widget previews and their names use the app's files. The page opens in the
visitor's browser language, and the menu at the top changes it. To check a
language, run `npm run site` and open
[localhost:5174/de/](http://localhost:5174/de/).

The order of that menu is in `site/src/i18n/languageOrder.ts`. A new language
comes last until it has a place there. In development, `/en-xa/` shows a
made-up test language that makes untranslated text stand out.

Texts of the site's own components come from `useSiteT()` in
`site/src/i18n/siteLanguage.ts`. OpenKneeboard's menu names stay English, and
a quoted app label must match the app's own file; a test compares them.

## Change English text

Text on screen comes from `t('key')`, never from the component. Use
`useT('widgets/<id>')`, `useT('settings')` or `useT('common')` from
`@irdashies/i18n`; the main process uses `mainText()`. ESLint reports raw text
with `architecture/translated-ui-text`.

- Add the text to the English file. `npm run i18n:english` adds the keys of
  setting names and descriptions, and the limits of new `.short` keys.
- When the meaning of a text changes, give it a new key. The other languages
  then show the new English text instead of an outdated translation.
- When a key is renamed or removed, delete it from the other languages' files
  too, or the catalogue test fails on it as unknown. The new key shows in
  English until it is translated.
- Look texts up once per language or data change, not per telemetry update.
- Never compare, save or send translated text. Saved profiles, window titles
  and simulator values stay in English.
- `npm run i18n:english:check` and `npm run i18n:english:coverage` find text
  without a key.
