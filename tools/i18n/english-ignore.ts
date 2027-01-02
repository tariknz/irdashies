import type { VisibleText } from './english-extract';

/** Strings that look like text but are never translated, with the reason. */
export interface IgnoreRule {
  reason: string;
  file?: RegExp;
  usage?: RegExp;
  text?: RegExp;
}

/**
 * The reviewed list. The coverage script only asks it about text without a
 * key, and reports a rule that no longer matches anything. Keep each rule as
 * narrow as its reason: a rule for a whole file hides new text in that file.
 */
export const IGNORE: readonly IgnoreRule[] = [
  // Names.
  {
    reason: 'Car, series, manufacturer, track and country names and codes',
    file: /(CountryFlag|carManufacturerMapping|seriesMapping|nationality|lmu\/cars|iracingCarClasses|trackAliases|brokenTracks|gantryPitStops)\.tsx?$/,
  },
  {
    reason: 'Car, series, manufacturer, track and country names and codes',
    file: /storage\/lmuNationalities\.ts$/,
    text: /^GB-(ENG|SCT|WLS|NIR)$/,
  },
  {
    reason: 'Track ids the bundled dataset misspells',
    file: /frontend\/utils\/trackData\.ts$/,
    usage: /^field:(navarra speedmedium|oulton intbrittens|spielberg north)$/,
  },
  {
    reason: 'Car names and simulator IDs used to select pit service rules',
    file: /\/pitStop\/pitServiceRules\.ts$/,
    usage: /^field:(name|carIds)$/,
  },
  {
    reason: 'Car class names and codes',
    file: /(getCarClassDisplayName|formatClassLabel|lmu\/mapSession)\.ts$/,
    text: /^(GT3|LMP2|LMP3|GTP|HYPR|LGT3|LGTE|SUPR|LMGT3|LMGTE|IC|Hypercar|Innovative|Sports Car|LMU)$/,
  },
  {
    reason: 'Product, service, series and font names',
    text: /^(iRacing|Twitch|YouTube|HypeRate|Garage 61|irdashies|IMSA|WEC|F1|Le Mans Ultimate|irDashies|ir<1>Dashies<\/1>|irDashies \{\{version\}\}|Lato|Noto Sans|Figtree|Inter|Roboto)$/,
  },
  {
    reason: 'Product, service, series and font names',
    file: /^site\//,
    text: /^(GitHub|Discord|LMU)$/,
  },
  {
    reason:
      'Region codes, and the name and filler of the made-up test language',
    file: /shared\/i18n\/(languages|pseudo)\.ts$/,
    text: /^(PT|AO|MZ|GB|IE|AU|NZ|IN|ZA|Pseudo \[Þšéûðö\]|one two three four five six seven eight nine ten)$/,
  },
  {
    reason: 'Camera group names of the simulator',
    text: /^Far Chase$/,
  },

  // Written for the translation files themselves.
  {
    reason: 'Keys of the translation files',
    usage: /^(call:t|shown:(label|title|description))$/,
    text: /^(common:)?[a-z][\w-]*(\.[\w{}-]+)+$/,
  },

  // Written for developers.
  {
    reason: 'Errors for developers and logs; the interface shows its own text',
    usage: /^(throw|call:(\w*Error|fail|failOver))$/,
    // Messages from these files reach the user, so they need a key.
    file: /^(?!.*(lapTraceBridge|wheelImageUpload|storage\/dashboards|utils\/lapTrace\/)).*$/,
  },
  {
    // The window words the code of the error; the sentence goes to the log.
    reason: 'Errors for developers and logs; the interface shows its own text',
    file: /src\/app\/ibt\/ibtImport\.ts$/,
    usage: /^call:bad$/,
  },
  {
    reason: 'Errors for developers and logs; the interface shows its own text',
    file: /(lapTraceBridge|bridgeProxy|storage\/dashboards)\.ts$/,
    text: /^(Pit lane request failed$|Invalid payload|Fetching a lap trace from Garage 61|Default dashboard not found|Dashboard not found)/,
  },
  {
    reason: 'Log messages and their parts',
    usage:
      /^call:(warn|debugLog|notifyEach|logError|apply|applyBaselineSecurity|safe|runSafely|buildDebugSnapshot|reportCrash|listArchiveFiles|createArchiveWriter|pruneArchiveFile)$/,
  },
  {
    reason: 'Log messages and their parts',
    file: /(logSerialization|analytics\/logMessage|perfMetrics|perfRunConfig|types\/performance|hidReport|lmuSdkBridge|irsdk-node|sampleGate|trackWidth|worldTrack|lmu\/gameState|rest\/poller|rest\/tapeTransport|liveStandings\/client|ProcessorHost|useLapTraceRecorder|appUpdatePreference|storage\/pitLaneData|[rR]endererExposeBridge|RendererBridge)\.ts$/,
  },
  {
    reason: 'Log messages and their parts',
    file: /(lmu\/rest\/tasks|src\/widgetPreview|IndividualWidgetWindow|OverlayContainer|DockPanel|GantryStandingsHost|frontend\/App|iracingSdkBridge)\.tsx?$/,
    text: /^(\[\w+\] |telemetry replay$|(preview|widget|gantry-dock):\{\{type\}\}$|gantry-standings$|tape replay$)/,
  },
  {
    reason: 'Log messages and their parts',
    file: /RacePreview\.tsx$/,
    text: /^Preview telemetry$/,
  },
  {
    reason: 'Errors for developers and logs; the interface shows its own text',
    file: /src\/app\/storage\/keybindings\.ts$/,
    text: /^Shortcut already bound to /,
  },
  {
    reason: 'Pit stop learning exclusions in the diagnostic report',
    file: /\/processors\/pitStop\/(PitStopRecorder|pitStopModel)\.ts$/,
    usage: /^(field:overheadExcluded|return)$/,
    text: /^(invalid stop|no service|tyres requested|no measured fuel flow|unexplained delay)$/,
  },
  {
    reason: 'Error codes in logs',
    file: /src\/app\/storage\//,
    text: /^(UNKNOWN|EFBIG)$/,
  },
  {
    reason: 'Debug drawing, switched on by developers',
    file: /(TrackDebug\.tsx|radarDrawDebug\.ts)$/,
  },
  {
    reason: 'React display names',
    usage: /^assign:displayName$/,
  },

  // Data the app reads or sends.
  {
    reason: 'Telemetry names and simulator values that are not shown',
    file: /(lmu\/mapTelemetry|iracingSdkBridge|ibt\/ibtImport|src\/app\/processors\/\w+)\.ts$/,
    text: /^\w+$/,
  },
  {
    reason: 'Telemetry names and simulator values that are not shown',
    file: /(lmu\/mapSession|lmu\/rest\/tasks|useQualifyingGrid)\.ts$/,
    text: /^(\{\{\w+\}\} (m|kph)|Realistic|Cloudy|Clear|Rain|START|FINISH|SESSSET_\w+|Running)$/,
  },
  {
    reason: 'Simulator data tags and Windows registry paths, never shown',
    file: /lmu\/localRatings\/(parser|resultsDir)\.ts$/,
    text: /^(<Driver>|HKCU\\Software\\Valve\\Steam)$/,
  },
  {
    reason: 'Column names of an imported file',
    file: /garage61CsvImport\.ts$/,
    text: /^\w+$/,
  },
  {
    reason: 'irDashies API request headers, HTTP method and signing algorithm',
    file: /^src\/app\/api\/installation\.ts$/,
    usage:
      /^(field:(authorization|method|alg)|call:(importJWK|generateKeyPair))$/,
    text: /^(Bearer \{\{access\}\}|POST|ES256)$/,
  },
  {
    reason: 'Web requests and replies',
    file: /src\/app\/(webserver\/componentServer|lmu\/(raceos|rest|liveStandings)\/\w+|services\/iracePlanClient)\.ts$/,
    text: /^(GET|POST|SUB|Bearer \{\{apiKey\}\}|Access-Control-[\w-]+|Origin, X-Requested-With.*|Content-(Type|Length)|Cache-Control|Location|Not Found|Bad Request|Component server is running|Missing filename|Image not found|Failed to load image)$/,
  },
  {
    reason: 'HTML of the built-in web page; its texts are the webServer keys',
    file: /componentServer\.ts$/,
    text: /^</,
  },
  {
    reason: 'Setting values and ids',
    text: /^(Metric|Imperial|sessionVisibility\.\{\{key\}\}|ovalProfile\.|SHA-256|NFKD|interactive|T\{\{cornerMatch\}\})$/,
  },
  {
    // Saved with the lap; the widget words it by the kind of lap.
    reason: 'Setting values and ids',
    file: /sessionBestLapStore\.ts$/,
    text: /^Session Best$/,
  },
  {
    reason: 'Setting values and ids',
    file: /(SessionLapsItem\.tsx|lmu\/finishStatus\.ts)$/,
    text: /^(Elapsed|FINISHED)$/,
  },
  {
    reason: 'Product, service, series and font names',
    file: /radarDrawWarnings\.ts$/,
    text: /^Lato, sans-serif$/,
  },
  {
    reason: 'Setting values and ids',
    file: /(sessionBarItemRegistry|useFasterCarsSettings)\.tsx?$/,
    usage: /^(shown:header|field:\w+)$/,
  },
  {
    reason: 'Module paths and URLs',
    text: /^(\.\.?\/[\w./]+|https?:\/\/\S+|dashboard\.json)$/,
  },
  {
    reason: 'Module paths and URLs',
    file: /PreviewSettingsPanel\.tsx$/,
    text: /^@irdashies\//,
  },
  {
    reason: 'File type names',
    text: /^(JSON|CSV)$/,
  },
  {
    reason: 'Keyboard keys as Electron names them',
    file: /(KeybindingsSettings|SettingsLayout|types\/keybindings|ArcControls)\.tsx?$/,
    text: /^(Alt|Control|Fn|Hyper|Meta|Shift|Super|Symbol|Home|End|F\d+|Alt\+\w+)$/,
  },
  {
    reason: 'Overlay window titles, which capture tools find by name',
    file: /overlayManager\.ts$/,
    text: /^irDashies - \{\{id\}\}/,
  },

  // Samples.
  {
    reason: 'Sample data in a preview',
    file: /(BadgeFormatPreview|DriverNamePreview|BroadcastPreview|radarPreviewScene|DriverInfoRow)\.tsx?$/,
    text: /^([A-DR] \d.*|B|\d.*k|.*Verstappen.*|Preview Raceway|Rain started|Conditions)$/,
  },

  {
    reason: 'The recorded laps on the website',
    file: /^site\/src\/(sections\/(LapTraceDemo\.tsx|lapTraceCorners\.ts)|utils\/raceRecording\.ts)$/,
    text: /^(Full|Road Atlanta|BMW M4 GT3|T\d+(A\/B)?|Clutch|Personal [Bb]est)$/,
  },

  // Code.
  {
    reason: 'CSS, SVG and script',
    text: /^(\.[\w-]+(::| \{)|(min|max|blur)\(|oklch\(from |\dpx |0 25px|@layer |<userData>|M\{\{|L\{\{(x|lastX|playerX)|translateX|\{\{inside\}\} Z|w-max |inline-block |\[&|border[ -]|bg-|text-|stroke |markers |\(\(\) => |const \{ )/,
  },
  {
    reason: 'CSS, SVG and script',
    file: /storage\/lapTraceSerialiser\.ts$/,
    usage: /^field:source$/,
    text: /^\(\) => \{ /,
  },
  {
    reason: 'CSS, SVG and script',
    file: /TrackMap\/\w+Canvas\.tsx$/,
    text: /^white$/,
  },

  // Symbols.
  {
    reason: 'Numbers with a symbol',
    text: /^(x\{\{\w+\}\}|\{\{\w+\}\}(k|x|px)|\{\{\w+\}\}( \/ \{\{\w+\}\}){1,2} x|L-|R 0\.0)$/,
  },
  {
    reason: 'The P before a separately drawn position; see common:position',
    file: /(TowerRows|FlatTrackMapCanvas|TrackCanvas|trackDrawingUtils)\.tsx?$/,
    text: /^P$/,
  },
];

export const ignoreReason = (
  text: Pick<VisibleText, 'file' | 'usage'>,
  value: string,
  rules: readonly IgnoreRule[] = IGNORE
): IgnoreRule | undefined =>
  rules.find(
    (rule) =>
      (!rule.file || rule.file.test(text.file)) &&
      (!rule.usage || rule.usage.test(text.usage)) &&
      (!rule.text || rule.text.test(value))
  );
