import type { TranslationNamespace, WidgetId } from '../types';

/**
 * Widgets whose settings and display read `widgets/<id>.json`. Every other
 * widget keeps its own English text, whatever the language, so widgets can be
 * converted in groups.
 *
 * Adding an id also turns on the `architecture/translated-ui-text` lint rule
 * for the widget. That rule reads this file as text, so keep the list a plain
 * array of quoted ids.
 */
export const TRANSLATED_WIDGETS: readonly WidgetId[] = [
  // Standings
  'standings',
  'relative',
  'infobar',

  // Lap timing
  'battle',
  'deltaspeed',
  'laptimelog',
  'laptrace',
  'sectordelta',

  // Fuel and pit
  'fuel',
  'pitlanehelper',
  'pitstrategy',
  'stintplan',
  'strategytimeline',

  // Car and controls
  'input',
  'tachometer',
  'shiftlight',
  'carsystems',
  'damage',
  'tyrepanel',
  'brakepressure',
  'cruiseodometer',
  'frictioncircle',
  'steeringmeter',
  'suspensionposition',
  'stinthistory',
  'trackclock',
  'telemetryinspector',

  // Spotter, track and weather
  'radar',
  'blindspotmonitor',
  'fastercarsfrombehind',
  'flag',
  'rejoin',
  'slowcarahead',
  'map',
  'flatmap',
  'cornername',
  'weather',
  'wind',

  // Broadcast and streaming
  'broadcast',
  'broadcastevents',
  'broadcastpodium',
  'broadcastticker',
  'broadcastweather',
  'startinggrid',
  'streamchat',
  'heartrate',
  'garagecover',

  // Gantry
  'gantry',
];

/** Accepts a raw string, because dashboards can hold unknown ids. */
export const isTranslatedWidget = (
  id: string,
  translated: readonly string[] = TRANSLATED_WIDGETS
): boolean => translated.includes(id);

/** Another spelling of English, such as `en-GB`: its files hold only the differences. */
export const isEnglishVariant = (language: string): boolean =>
  language.startsWith('en-');

/**
 * The language a widget is shown in. A widget is either translated or wholly
 * English: one that is not listed, or has no file for the language, never
 * mixes the two. A variant of English needs no file, because both are English.
 */
export const widgetLanguage = (
  id: string,
  language: string,
  hasCatalogue: (language: string, namespace: TranslationNamespace) => boolean,
  translated: readonly string[] = TRANSLATED_WIDGETS
): string =>
  isTranslatedWidget(id, translated) &&
  (isEnglishVariant(language) ||
    hasCatalogue(language, `widgets/${id as WidgetId}`))
    ? language
    : 'en';
