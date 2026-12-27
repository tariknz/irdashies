import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('../src/frontend/', import.meta.url));
const components = join(frontend, 'components');

function widgetOf(file) {
  const path = relative(components, file);
  if (isAbsolute(path) || path.startsWith('..' + sep)) return;
  const [name] = path.split(sep);
  if (existsSync(join(components, name, 'widget.ts'))) return name;
}

const widgetImports = {
  meta: {
    schema: [],
    messages: {
      cross:
        'Move shared logic out of widget {{owner}} before importing it here.',
    },
  },
  create(context) {
    const file = context.filename;
    const widget = widgetOf(file);
    if (!widget) return {};
    const check = (node) => {
      const spec = node.source?.value;
      if (typeof spec !== 'string') return;
      let target;
      if (spec.startsWith('.')) target = resolve(dirname(file), spec);
      else if (spec.startsWith('@irdashies/frontend/'))
        target = resolve(frontend, spec.slice('@irdashies/frontend/'.length));
      else return;
      const owner = widgetOf(target);
      if (owner && owner !== widget)
        context.report({ node, messageId: 'cross', data: { owner } });
    };
    return {
      ImportDeclaration: check,
      ImportExpression: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
};

const asyncStorage = {
  meta: {
    schema: [],
    messages: { sync: 'Use node:fs/promises for storage I/O.' },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (
          !['fs', 'node:fs'].includes(node.source.value) ||
          node.importKind === 'type'
        )
          return;
        for (const spec of node.specifiers) {
          if (spec.importKind === 'type') continue;
          if (spec.type === 'ImportSpecifier') {
            if (spec.imported.name?.endsWith('Sync'))
              context.report({ node: spec, messageId: 'sync' });
            continue;
          }
          for (const variable of context.sourceCode.getDeclaredVariables(
            spec
          )) {
            for (const ref of variable.references) {
              const member = ref.identifier.parent;
              if (member.type !== 'MemberExpression') continue;
              const method = member.computed
                ? member.property.value
                : member.property.name;
              if (typeof method === 'string' && method.endsWith('Sync'))
                context.report({ node: member, messageId: 'sync' });
            }
          }
        }
      },
    };
  },
};

const plainUiText = {
  meta: {
    schema: [],
    messages: { emoji: 'Use a Phosphor icon for graphical UI labels.' },
  },
  create(context) {
    const check = (node, text) => {
      if (
        typeof text === 'string' &&
        /[\p{Emoji_Presentation}\uFE0F\u20E3]/u.test(text)
      )
        context.report({ node, messageId: 'emoji' });
    };
    return {
      JSXText: (node) => check(node, node.value),
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
    };
  },
};

const settingsSections = join(components, 'Settings', 'sections');

/**
 * The widgets each settings file belongs to: `sections/<name>.tsx`, or the
 * folder `sections/<name>/`. A file of the settings interface is not listed.
 */
export const WIDGET_SECTIONS = {
  '../components/PitLaneCalibrationSettings': ['pitlanehelper'],
  BattleSettings: ['battle'],
  BlindSpotMonitorSettings: ['blindspotmonitor'],
  BroadcastEventsSettings: ['broadcastevents'],
  BroadcastPodiumSettings: ['broadcastpodium'],
  BroadcastSettings: ['broadcast'],
  BroadcastTickerSettings: ['broadcastticker'],
  BroadcastWeatherSettings: ['broadcastweather'],
  StartingGridSettings: ['startinggrid'],
  // Drawn on the page of every broadcast module.
  ...Object.fromEntries(
    [
      'BroadcastExcludedCarsSettings',
      'BroadcastGroupSettings',
      'BroadcastHeading',
      'BroadcastModuleDescription',
      'BroadcastPreview',
      'BroadcastTransitionSettings',
    ].map((section) => [
      section,
      [
        'broadcast',
        'broadcastevents',
        'broadcastpodium',
        'broadcastticker',
        'broadcastweather',
        'startinggrid',
      ],
    ])
  ),
  CarSystemsSettings: ['carsystems'],
  CornerNameSettings: ['cornername'],
  DamageSettings: ['damage'],
  DeltaSpeedSettings: ['deltaspeed'],
  DrivingMetricSettings: [
    'brakepressure',
    'cruiseodometer',
    'frictioncircle',
    'steeringmeter',
    'stinthistory',
    'suspensionposition',
    'trackclock',
    'tyrepanel',
  ],
  FasterCarsFromBehindSettings: ['fastercarsfrombehind'],
  FlagSettings: ['flag'],
  FlatTrackMapSettings: ['flatmap'],
  FuelSettings: ['fuel'],
  GantryDockSettings: ['gantry'],
  GantryPitStopSettings: ['gantry'],
  GantrySettings: ['gantry'],
  GantryStandingsSettings: ['gantry'],
  GarageCoverSettings: ['garagecover'],
  HeartRateSettings: ['heartrate'],
  InformationBarSettings: ['infobar'],
  InputSettings: ['input'],
  LapTimeLogSettings: ['laptimelog'],
  LapTraceHelp: ['laptrace'],
  LapTraceSettings: ['laptrace'],
  LayoutVisualizer: ['fuel', 'input', 'laptrace'],
  PitlaneHelperSettings: ['pitlanehelper'],
  RadarSettings: ['radar'],
  RejoinIndicatorSettings: ['rejoin'],
  RelativeSettings: ['relative'],
  SectorDeltaSettings: ['sectordelta'],
  ShiftLightSettings: ['shiftlight'],
  SlowCarAheadSettings: ['slowcarahead'],
  StandingsSettings: ['standings'],
  StintPlanSettings: ['stintplan'],
  StrategyTimelineSettings: ['strategytimeline'],
  StreamChatSettings: ['streamchat'],
  TachometerSettings: ['tachometer'],
  TelemetryInspectorSettings: ['telemetryinspector'],
  TrackMapSettings: ['map'],
  WeatherSettings: ['weather'],
  WindSettings: ['wind'],
};

/** The ids in `TRANSLATED_WIDGETS`, read without a TypeScript build. */
export function readTranslatedWidgets(
  source = readFileSync(
    new URL('../src/locales/translatedWidgets.ts', import.meta.url),
    'utf8'
  )
) {
  const list = /TRANSLATED_WIDGETS[^=]*=\s*\[([^\]]*)\]/.exec(source)?.[1];
  if (list === undefined)
    throw new Error('No TRANSLATED_WIDGETS array in translatedWidgets.ts');
  const code = list.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  return [...code.matchAll(/['"]([^'"]+)['"]/g)].map(([, id]) => id);
}

/** The widgets a file belongs to; none for a file of the interface. */
function widgetIdsOf(file) {
  const folder = widgetOf(file);
  if (folder) {
    const source = readFileSync(join(components, folder, 'widget.ts'), 'utf8');
    return [...source.matchAll(/\bid:\s*'([^']+)'/g)].map(([, id]) => id);
  }
  const path = relative(settingsSections, file);
  if (isAbsolute(path)) return [];
  const parts = path.split(sep);
  // Outside the folder the whole path counts: `../components/<name>`.
  const section = (parts[0] === '..' ? parts.join('/') : parts[0]).replace(
    /\.tsx?$/,
    ''
  );
  return Object.hasOwn(WIDGET_SECTIONS, section)
    ? WIDGET_SECTIONS[section]
    : [];
}

// Names and units that are written the same in every language.
const KEPT_WORDS = new Set(
  (
    'iR SR DNF ABS TC DRS LMU iRacing irDashies OBS VR Twitch YouTube Discord ' +
    'GitHub Garage61 HypeRate km mph kph kPa psi kg lb lbs gal ms rpm RPM Nm mm cm px ' +
    // The two halves of the logo.
    'ir Dashies'
  ).split(' ')
);

/** A web address or a file name, which is shown as it is. */
const isAddress = (text) => /^\s*(https?:\/\/\S+|[\w-]+\.json)\s*$/.test(text);

/** Whether text holds a word: not only symbols, numbers, units or P1. */
const hasWords = (text) =>
  !isAddress(text) &&
  (text.replace(/&#?\w+;/g, ' ').match(/[\p{L}\p{N}]+/gu) ?? []).some(
    (word) => /^\p{L}{2,}/u.test(word) && !KEPT_WORDS.has(word)
  );

/** `pitWindow.title`, `track-temp` or `text-white p-2`: code, not text. */
const isCode = (text) =>
  /^[\w-]+(\.[\w-]+)+$/.test(text) ||
  /^[a-z][a-zA-Z0-9_]*$/.test(text) ||
  /^[a-z]+:\S+$/.test(text) ||
  (/^[a-z0-9:[\]/.#%()_\s-]+$/.test(text) && /[a-z]-[a-z0-9[]/.test(text));

const TEXT_NAME =
  /^(?:title|label|description|placeholder|alt|tip|message|tooltip|text|heading|caption|aria-(?:label|description|placeholder|roledescription|valuetext))$|(?:Title|Label|Description|Placeholder|Tooltip|Message|Text|Heading|Caption)$/;

const translatedUiText = {
  meta: {
    schema: [
      {
        type: 'object',
        properties: {
          /** Also check files that belong to no widget. */
          interface: { type: 'boolean' },
          /** Replaces TRANSLATED_WIDGETS, for tests. */
          translatedWidgets: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      raw: "Move '{{text}}' to its translation file and read it with useT.",
    },
  },
  create(context) {
    const [options = {}] = context.options;
    const translated = options.translatedWidgets ?? readTranslatedWidgets();
    const ids = widgetIdsOf(context.filename);
    // A file shared by several widgets counts once all of them are converted.
    const enforced = ids.length
      ? ids.every((id) => translated.includes(id))
      : options.interface === true;
    if (!enforced) return {};

    const report = (node, text) =>
      context.report({
        node,
        messageId: 'raw',
        data: { text: text.trim().replace(/\s+/g, ' ').slice(0, 40) },
      });
    /** Follows a value to the text it can give; a call such as t() is fine. */
    const check = (node, allowCode) => {
      switch (node?.type) {
        case 'JSXExpressionContainer':
        case 'TSAsExpression':
        case 'TSSatisfiesExpression':
        case 'TSNonNullExpression':
          return check(node.expression, allowCode);
        case 'ConditionalExpression':
          check(node.consequent, allowCode);
          return check(node.alternate, allowCode);
        case 'LogicalExpression':
        case 'BinaryExpression':
          // `a === 'race'` compares; only `+` joins text.
          if (node.type === 'BinaryExpression' && node.operator !== '+') return;
          check(node.left, allowCode);
          return check(node.right, allowCode);
        case 'TemplateLiteral': {
          const text = node.quasis.map((q) => q.value.cooked).join(' ');
          // A value stands in for each hole: `widget.${id}.name` is a key.
          const filled = node.quasis.map((q) => q.value.cooked).join('x');
          if (hasWords(text) && !(allowCode && isCode(filled)))
            report(node, text);
          // `${wet ? 'Wet' : 'Dry'}` gives text too.
          for (const expression of node.expressions)
            check(expression, allowCode);
          return;
        }
        case 'Literal':
          if (
            typeof node.value === 'string' &&
            hasWords(node.value) &&
            !(allowCode && isCode(node.value))
          )
            report(node, node.value);
      }
    };
    return {
      JSXText(node) {
        if (hasWords(node.value)) report(node, node.value);
      },
      'JSXElement > JSXExpressionContainer'(node) {
        // The content of `<style>` is CSS.
        if (node.parent.openingElement.name.name !== 'style')
          check(node, false);
      },
      'JSXFragment > JSXExpressionContainer': (node) => check(node, false),
      JSXAttribute(node) {
        if (TEXT_NAME.test(node.name.name)) check(node.value, true);
      },
      Property(node) {
        const name = node.key.name ?? node.key.value;
        if (!node.computed && TEXT_NAME.test(name)) check(node.value, true);
      },
      'CallExpression[callee.property.name=/^(fillText|strokeText)$/]'(node) {
        check(node.arguments[0], false);
      },
    };
  },
};

export default {
  rules: {
    'widget-imports': widgetImports,
    'async-storage': asyncStorage,
    'plain-ui-text': plainUiText,
    'translated-ui-text': translatedUiText,
  },
};
