import type {
  DashboardLayout,
  DashboardWidget,
  DashboardProfile,
  ProfileLeague,
} from '@irdashies/types';
import {
  emitBeforeProfileChange,
  emitDashboardUpdated,
  emitDashboardsSaved,
} from './dashboardEvents';
import {
  defaultDashboard,
  deepMergeConfig,
  normalizeProfileLeague,
  normalizeReactiveColumns,
  normalizeWidgetScale,
  WIDGET_SCALE,
} from '@irdashies/types';
import {
  commitConfigChange,
  readData,
  readDataAsync,
  writeData,
  writeDataAsync,
} from './storage';
import {
  writeFile,
  mkdir,
  readFile,
  unlink,
  readdir,
  stat,
} from 'node:fs/promises';
import { resolve, basename, sep } from 'node:path';
import { homedir } from 'node:os';
import { app } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { isWheelImageFilename } from '@irdashies/shared/wheelImage';
import logger from '../logger';
import { publishImageAsset } from './publishImageAsset';
import { migrateLegacyStreamChat } from './streamChatMigration';
import {
  isHashedGarageCover,
  referencedGarageCovers,
  unusedGarageCovers,
} from './garageCoverCleanup';
import { migrateLapTraceLayout } from './lapTraceLayoutMigration';
import { migrateFasterCarsDisplayOrder } from './fasterCarsDisplayOrderMigration';

const DASHBOARDS_KEY = 'dashboards';
const PROFILES_KEY = 'profiles';
const CURRENT_PROFILE_KEY = 'currentProfile';

const GANTRY_THRESHOLDS_VERSION = 3;
const GANTRY_THRESHOLD_KEYS = [
  'slowSpeedThreshold',
  'slowDurationSeconds',
  'impactDecelKmhPerSec',
  'impactMinSpeed',
  'offTrackDurationSeconds',
  'pitEntryDurationSeconds',
  'cooldownSeconds',
] as const;

/**
 * Gantry thresholds have changed meaning twice, and neither change is safe to
 * convert. Version 2 moved the durations from frame counts to seconds, where a
 * saved 3-frame debounce reads as a valid 3 seconds and nothing rejects it.
 * Version 3 replaced the three sudden-stop settings with a deceleration rate,
 * which has no equivalent in the old values. Configs below the current version
 * have their thresholds dropped back to the defaults once.
 */
const migrateGantryThresholds = (
  saved: Record<string, unknown> | undefined,
  defaults: Record<string, unknown>,
  merged: Record<string, unknown>
): Record<string, unknown> => {
  const savedVersion = saved?.thresholdsVersion;
  if (
    typeof savedVersion === 'number' &&
    savedVersion >= GANTRY_THRESHOLDS_VERSION
  ) {
    return merged;
  }
  logger.info(
    '[Dashboards] Resetting Gantry thresholds to defaults: saved values are from an earlier threshold schema'
  );
  const reset: Record<string, unknown> = {
    ...merged,
    thresholdsVersion: GANTRY_THRESHOLDS_VERSION,
  };
  for (const key of GANTRY_THRESHOLD_KEYS) {
    reset[key] = defaults[key];
  }
  return reset;
};

/** Radar tuning the pole-side learning used; the pole side is fixed now. */
const REMOVED_RADAR_TUNING_KEYS = ['poleLearnAfterS', 'poleFlipFrames'];

const dropRemovedRadarTuning = (
  merged: Record<string, unknown>
): Record<string, unknown> => {
  const tuning = merged.tuning;
  if (!tuning || typeof tuning !== 'object' || Array.isArray(tuning)) {
    return merged;
  }
  const kept = Object.fromEntries(
    Object.entries(tuning).filter(
      ([key]) => !REMOVED_RADAR_TUNING_KEYS.includes(key)
    )
  );
  return { ...merged, tuning: kept };
};

const isDashboardChanged = (
  oldDashboard: DashboardLayout | undefined,
  newDashboard: DashboardLayout
): boolean => {
  if (!oldDashboard) return true;

  // Compare generalSettings
  if (
    JSON.stringify(oldDashboard.generalSettings) !==
    JSON.stringify(newDashboard.generalSettings)
  ) {
    return true;
  }

  // Compare widgets length (stored data may lack widgets, R8.3)
  if (
    !Array.isArray(oldDashboard.widgets) ||
    oldDashboard.widgets.length !== newDashboard.widgets.length
  ) {
    return true;
  }

  // Compare each widget
  return oldDashboard.widgets.some((oldWidget, index) => {
    const newWidget = newDashboard.widgets[index];
    return JSON.stringify(oldWidget) !== JSON.stringify(newWidget);
  });
};

export const getOrCreateDefaultDashboard = () => {
  const currentProfileId = getCurrentProfileId();
  return getOrCreateDefaultDashboardForProfile(currentProfileId);
};

const isWidgetLayout = (value: unknown): value is DashboardWidget['layout'] => {
  if (typeof value !== 'object' || value === null) return false;
  const { x, y, width, height } = value as Record<string, unknown>;
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    [width, height].every((size) => Number.isFinite(size) && Number(size) > 0)
  );
};

/**
 * A stored widget the overlays can lay out. An invalid layout comes from the
 * default widget of its type and the rest of the user's widget is kept; a
 * missing `enabled` stays off, as it was read before. Entries with no layout
 * to fall back on are dropped.
 */
const toStoredWidget = (value: unknown): DashboardWidget | undefined => {
  const widget =
    typeof value === 'object' && value !== null
      ? (value as Partial<Record<keyof DashboardWidget, unknown>>)
      : undefined;
  if (typeof widget?.id !== 'string') {
    logger.warn(
      '[toStoredWidget] Dropped a stored entry without an id:',
      value
    );
    return undefined;
  }
  const typeId = typeof widget.type === 'string' ? widget.type : widget.id;
  const storedLayout = isWidgetLayout(widget.layout)
    ? widget.layout
    : undefined;
  const layout =
    storedLayout ??
    defaultDashboard.widgets.find((w) => w.id === typeId)?.layout;
  if (!layout) {
    logger.warn(
      '[toStoredWidget] Dropped widget with no usable layout:',
      widget.id,
      widget.layout
    );
    return undefined;
  }
  if (!storedLayout) {
    logger.warn(
      '[toStoredWidget] Replaced an invalid layout with the default for:',
      widget.id,
      widget.layout
    );
  }
  // Spread in place so key order, and the change check, stay the same.
  const repaired: DashboardWidget = {
    ...(value as DashboardWidget),
    enabled: widget.enabled === true,
    layout: { ...layout },
  };
  if (typeof repaired.type !== 'string') delete repaired.type;
  // Standings originally stored its content scale in its own config. Move it
  // before merging defaults, including for custom instances of that type.
  if (
    typeId === 'standings' &&
    typeof repaired.config === 'object' &&
    repaired.config !== null &&
    !Array.isArray(repaired.config) &&
    Object.hasOwn(repaired.config, 'scale')
  ) {
    if (repaired.scale === undefined) {
      repaired.scale = normalizeWidgetScale(repaired.config.scale);
    }
    repaired.config = { ...repaired.config };
    delete repaired.config.scale;
  }
  if (repaired.scale !== undefined) {
    repaired.scale = normalizeWidgetScale(repaired.scale);
  }
  return repaired;
};

type StoredGeneralSettings = NonNullable<DashboardLayout['generalSettings']> & {
  settingsTheme?: unknown;
};

const COLOR_PALETTES: readonly unknown[] = [
  'default',
  'black',
  'zinc',
  'stone',
];
const COMPACT_MODES: readonly unknown[] = ['off', 'compact', 'ultra'];

const sanitizeGeneralSettings = (
  settings: StoredGeneralSettings
): StoredGeneralSettings => {
  delete settings.settingsTheme;
  const colorPalette: unknown = settings.colorPalette;
  if (colorPalette !== undefined && !COLOR_PALETTES.includes(colorPalette)) {
    settings.colorPalette = 'default';
  }
  const compactMode: unknown = settings.compactMode;
  if (compactMode === true) {
    settings.compactMode = 'compact';
  } else if (
    compactMode !== undefined &&
    !COMPACT_MODES.includes(compactMode)
  ) {
    settings.compactMode = 'off';
  }
  return settings;
};

/**
 * A stored dashboard with what it predates filled in: widgets added since,
 * general settings and config values from the defaults, and the config
 * migrations. Stored data is untrusted (R8.3): widgets are repaired or
 * dropped (see toStoredWidget, which logs both) instead of failing the whole
 * dashboard. Doesn't touch storage; callers save.
 */
export const withDashboardDefaults = (
  rawDashboard: DashboardLayout
): DashboardLayout => {
  // Renamed widgets must be migrated before missing ones are appended, or the
  // new id gets a disabled default and the legacy widget is discarded later.
  const dashboard = migrateLegacyStreamChat(rawDashboard);
  const storedWidgets = Array.isArray(dashboard.widgets)
    ? dashboard.widgets.flatMap((value) => toStoredWidget(value) ?? [])
    : [];

  // check missing widgets
  const missingWidgets = defaultDashboard.widgets.filter(
    (defaultWidget) =>
      !storedWidgets.find((widget) => widget.id === defaultWidget.id)
  );

  const generalSettings = sanitizeGeneralSettings({
    ...defaultDashboard.generalSettings,
    ...dashboard.generalSettings,
  });

  return {
    ...dashboard,
    generalSettings,
    widgets: [...storedWidgets, ...missingWidgets].map((widget) => {
      // A second instance (id `fuel-2`, type `fuel`) takes its type's defaults.
      const type = widget.type || widget.id;
      const defaultWidget = defaultDashboard.widgets.find((w) => w.id === type);
      if (!defaultWidget?.config) return widget;
      const defaults = defaultWidget.config as Record<string, unknown>;
      // Before the merge: the default layout tree would otherwise stand in
      // for the one this migration builds from the old settings.
      const saved =
        type === 'laptrace'
          ? migrateLapTraceLayout(widget.config)
          : type === 'fastercarsfrombehind'
            ? migrateFasterCarsDisplayOrder(widget.config)
            : widget.config;
      const merged = deepMergeConfig(defaults, saved) as Record<
        string,
        unknown
      >;
      if (type === 'standings' || type === 'relative') {
        merged.reactiveColumns = normalizeReactiveColumns(
          merged.reactiveColumns
        );
      }
      if (type === 'input') {
        const wheel = (
          merged.steer as { config?: Record<string, unknown> } | undefined
        )?.config;
        if (wheel && typeof wheel === 'object') {
          delete wheel.customImage;
          if (!isWheelImageFilename(wheel.customImageFilename)) {
            delete wheel.customImageFilename;
          }
        }
      }
      return {
        ...widget,
        config:
          widget.id === 'gantry'
            ? migrateGantryThresholds(
                widget.config as Record<string, unknown> | undefined,
                defaults,
                merged
              )
            : widget.id === 'radar'
              ? dropRemovedRadarTuning(merged)
              : merged,
      };
    }),
  };
};

export const getOrCreateDefaultDashboardForProfile = (profileId: string) => {
  const savedDashboard = getDashboard(profileId);

  if (savedDashboard) {
    const updatedDashboard = withDashboardDefaults(savedDashboard);
    saveDashboard(profileId, updatedDashboard);
    return updatedDashboard;
  }

  saveDashboard(profileId, defaultDashboard);

  return defaultDashboard;
};

/**
 * Fills in what stored dashboards predate (see withDashboardDefaults) for
 * every inactive profile, so a profile saved by an older version doesn't hand
 * its widgets and settings pages missing values. The active profile is filled
 * in as it loads (getOrCreateDefaultDashboard), and a profile as it becomes
 * active (setCurrentProfile). Runs in memory and writes once; it never stops
 * startup over bad stored data.
 */
export const applyDefaultsToAllProfiles = () => {
  try {
    const dashboards = listDashboards();
    const currentProfileId = getCurrentProfileId();
    const updated = { ...dashboards };
    let changed = false;
    for (const profile of listProfiles()) {
      const id: unknown = profile?.id;
      if (typeof id !== 'string' || id === currentProfileId) continue;
      const dashboard = dashboards[id];
      if (typeof dashboard !== 'object' || dashboard === null) continue;
      try {
        const next = withDashboardDefaults(dashboard);
        if (JSON.stringify(next) !== JSON.stringify(dashboard)) {
          updated[id] = next;
          changed = true;
        }
      } catch (error) {
        logger.warn(
          '[applyDefaultsToAllProfiles] Could not fill in defaults for profile:',
          id,
          error
        );
      }
    }
    // Inactive profiles only, so there is nothing to emit.
    if (changed) writeData(DASHBOARDS_KEY, updated);
  } catch (error) {
    logger.warn('[applyDefaultsToAllProfiles] Skipped:', error);
  }
};

export const listDashboards = () => {
  const dashboards = readData<Record<string, DashboardLayout>>(DASHBOARDS_KEY);
  if (!dashboards) return {};

  return dashboards;
};

export const getDashboard = (id: string) => {
  const dashboards = readData<Record<string, DashboardLayout>>(DASHBOARDS_KEY);
  if (!dashboards) return null;

  return dashboards[id] ?? null;
};

export const getDashboardAsync = async (id: string) => {
  const dashboards =
    await readDataAsync<Record<string, DashboardLayout>>(DASHBOARDS_KEY);
  return dashboards?.[id] ?? null;
};

export const updateDashboardWidget = (
  updatedWidget: DashboardWidget,
  dashboardId = 'default'
) => {
  const dashboard = getDashboard(dashboardId);
  if (!dashboard) {
    throw new Error('Default dashboard not found');
  }

  const updatedDashboard = {
    ...dashboard,
    widgets: dashboard.widgets.map((existingWidget) =>
      existingWidget.id === updatedWidget.id ? updatedWidget : existingWidget
    ),
  };

  saveDashboard(dashboardId, updatedDashboard);
};

export const saveDashboard = (
  id: string | 'default',
  value: DashboardLayout,
  saveId?: string,
  persist: typeof writeData = writeData
) => {
  const dashboards = listDashboards();
  const existingDashboard = dashboards[id];

  const mergedGeneralSettings = sanitizeGeneralSettings({
    ...existingDashboard?.generalSettings,
    ...value.generalSettings,
  });
  const mergedDashboard: DashboardLayout = {
    ...existingDashboard,
    ...value,
    widgets: value.widgets || existingDashboard?.widgets || [],
    generalSettings: mergedGeneralSettings,
  };
  // Only save and emit if there are actual changes
  if (isDashboardChanged(existingDashboard, mergedDashboard)) {
    dashboards[id] = mergedDashboard;
    logger.info('[saveDashboard] Writing to storage for profile:', id);
    persist(DASHBOARDS_KEY, dashboards);
    emitDashboardsSaved();

    // Only emit dashboard updated event if this is the currently active profile
    // This prevents overlay refreshes when creating/modifying non-active profiles
    const currentProfileId = getCurrentProfileId();
    if (id === currentProfileId) {
      emitDashboardUpdated(mergedDashboard, saveId);
    } else {
      logger.info(
        '[saveDashboard] Not emitting update - not current profile (saved:',
        id,
        ', current:',
        currentProfileId,
        ')'
      );
    }
  } else {
    logger.info('[saveDashboard] Dashboard unchanged, not saving');
  }
};

export const resetDashboard = async (
  resetEverything = false,
  dashboardId = 'default'
) => {
  const makeReset = (dashboard: DashboardLayout): DashboardLayout => {
    if (resetEverything) return defaultDashboard;
    // Reset only widget configurations while preserving positions and enabled states
    const resetDashboard: DashboardLayout = {
      ...dashboard,
      widgets: dashboard.widgets.map((widget) => {
        const defaultWidget = defaultDashboard.widgets.find(
          (w) => w.id === widget.id
        );
        return {
          ...widget,
          scale: WIDGET_SCALE.default,
          config: defaultWidget?.config || widget.config,
        };
      }),
      generalSettings: {
        ...defaultDashboard.generalSettings,
      },
    };

    return resetDashboard;
  };
  let staged: { source: DashboardLayout; reset: DashboardLayout } | undefined;
  await commitConfigChange((contents) => {
    const layouts = contents[DASHBOARDS_KEY] as Record<string, DashboardLayout>;
    const current = layouts?.[dashboardId];
    if (!staged) {
      // Earlier saves may have rolled back while this reset waited in the queue.
      if (!current) throw new Error('Dashboard not found');
      staged = { source: current, reset: makeReset(current) };
    } else if (
      !current ||
      (current !== staged.source &&
        JSON.stringify(current) !== JSON.stringify(staged.source))
    ) {
      // The disk snapshot may be a copy. Preserve a genuinely newer live layout.
      return contents;
    }
    return {
      ...contents,
      [DASHBOARDS_KEY]: { ...layouts, [dashboardId]: staged.reset },
    };
  });
  if (!staged) throw new Error('Dashboard reset was not staged');
  const latest = getDashboard(dashboardId);
  if (latest === staged.reset && isDashboardChanged(staged.source, latest)) {
    emitDashboardsSaved();
    if (getCurrentProfileId() === dashboardId) emitDashboardUpdated(latest);
  }
  return latest ?? staged.reset;
};

const removeUnusedGarageCovers = async (
  assetsPath: string,
  keep: string
): Promise<void> => {
  try {
    const referenced = referencedGarageCovers(Object.values(listDashboards()));
    const names = (await readdir(assetsPath)).filter(isHashedGarageCover);
    const files = await Promise.all(
      names.map(async (name) => ({
        name,
        mtimeMs: (await stat(resolve(assetsPath, name))).mtimeMs,
      }))
    );
    for (const name of unusedGarageCovers(
      files,
      referenced,
      keep,
      Date.now()
    )) {
      await unlink(resolve(assetsPath, name));
    }
  } catch (err) {
    logger.warn('[GarageCover] Could not remove unused cover images', err);
  }
};

let coverWrites: Promise<unknown> = Promise.resolve();

export const saveGarageCoverImage = (buffer: Uint8Array): Promise<string> => {
  const write = coverWrites.then(() => writeGarageCoverImage(buffer));
  coverWrites = write.catch(() => undefined);
  return write;
};

const writeGarageCoverImage = async (buffer: Uint8Array): Promise<string> => {
  try {
    const userDataPath = app.getPath('userData');
    const assetsPath = resolve(userDataPath, 'frontend', 'assets', 'img');

    await mkdir(assetsPath, { recursive: true });

    let extension = 'png'; // default

    if (buffer.length >= 4) {
      // Check PNG signature: 89 50 4E 47
      if (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      ) {
        extension = 'png';
      }
      // Check JPEG signature: FF D8 FF
      else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        extension = 'jpg';
      }
      // Check GIF signature: 47 49 46
      else if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
        extension = 'gif';
      }
      // Check WebP signature: RIFF...WEBP
      else if (
        buffer[0] === 0x52 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x46 &&
        buffer.length >= 12 &&
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
      ) {
        extension = 'webp';
      }
    }

    const hash = createHash('sha1').update(buffer).digest('hex').slice(0, 10);
    const imagePath = resolve(assetsPath, `custom-cover-${hash}.${extension}`);
    logger.info(
      '[GarageCover] Writing to:',
      imagePath,
      'Extension detected:',
      extension
    );
    await writeFile(imagePath, buffer);
    logger.info('[GarageCover] File written successfully');
    await removeUnusedGarageCovers(assetsPath, basename(imagePath));

    return imagePath;
  } catch (err) {
    logger.error('[GarageCover] Error saving image:', err);
    throw err;
  }
};

export const getGarageCoverImageAsDataUrl = async (
  imageFilenameOrPath: string
): Promise<string | null> => {
  try {
    const userDataPath = app.getPath('userData');
    const allowedBase = resolve(userDataPath, 'frontend', 'assets', 'img');
    const filename = basename(imageFilenameOrPath);
    if (isWheelImageFilename(filename.toLowerCase())) return null;
    const imagePath = resolve(allowedBase, filename);
    if (!imagePath.startsWith(allowedBase + sep)) {
      logger.warn(
        'Blocked path traversal attempt in getGarageCoverImageAsDataUrl:',
        imageFilenameOrPath
      );
      return null;
    }

    const buffer = await readFile(imagePath);
    const base64 = Buffer.from(buffer).toString('base64');

    const extension = imagePath.toLowerCase().split('.').pop() || 'png';
    const mimeTypeMap: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
    };
    const mimeType = mimeTypeMap[extension] || 'image/png';

    return `data:${mimeType};base64,${base64}`;
  } catch (err) {
    logger.error('Error reading garage cover image:', err);
    return null;
  }
};

const playerIconErrorDetails = (error: unknown) => ({
  code: (error as NodeJS.ErrnoException | null)?.code,
  message: (error instanceof Error ? error.message : String(error))
    .replaceAll(app.getPath('userData'), '<userData>')
    .replaceAll(homedir(), '<home>'),
});

// Profiles and in-flight settings updates can share an uploaded image. Keep
// image files when replacing/removing icons; unused uploads remain on disk.
export const savePlayerIconImage = async (
  buffer: Uint8Array
): Promise<string> => {
  try {
    const userDataPath = app.getPath('userData');
    const assetsPath = resolve(userDataPath, 'frontend', 'assets', 'img');

    await mkdir(assetsPath, { recursive: true });

    let extension = 'png';

    if (buffer.length >= 4) {
      if (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      ) {
        extension = 'png';
      } else if (
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      ) {
        extension = 'jpg';
      } else if (
        buffer[0] === 0x47 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46
      ) {
        extension = 'gif';
      } else if (
        buffer[0] === 0x52 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x46 &&
        buffer.length >= 12 &&
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
      ) {
        extension = 'webp';
      } else if (
        Buffer.from(buffer.slice(0, 1024)).toString('utf8').includes('<svg')
      ) {
        extension = 'svg';
      }
    }

    // Content-based names make replacements visible to the live map and reuse
    // the same path for identical uploads.
    const hash = createHash('sha1').update(buffer).digest('hex').slice(0, 10);
    const imagePath = resolve(assetsPath, `player-icon-${hash}.${extension}`);

    await publishImageAsset(imagePath, buffer);
    logger.info('[PlayerIcon] File written successfully');

    return imagePath;
  } catch (err) {
    logger.error(
      '[PlayerIcon] Error saving image:',
      playerIconErrorDetails(err)
    );
    throw err;
  }
};

// Bound missing-file diagnostics to 100 unique names per process. Successful
// reads reset that name so a later deletion can be diagnosed again.
const missingPlayerIcons = new Set<string>();
const MAX_MISSING_ICON_WARNINGS = 100;

export const getPlayerIconImageAsDataUrl = async (
  imageFilenameOrPath: string
): Promise<string | null> => {
  try {
    const userDataPath = app.getPath('userData');
    const allowedBase = resolve(userDataPath, 'frontend', 'assets', 'img');
    const filename = basename(imageFilenameOrPath);
    if (isWheelImageFilename(filename.toLowerCase())) return null;
    const imagePath = resolve(allowedBase, filename);
    if (!imagePath.startsWith(allowedBase + sep)) {
      logger.warn(
        'Blocked path traversal attempt in getPlayerIconImageAsDataUrl:',
        basename(imageFilenameOrPath)
      );
      return null;
    }

    const buffer = await readFile(imagePath);
    const extension = imagePath.toLowerCase().split('.').pop() || 'png';
    const mimeTypeMap: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      svg: 'image/svg+xml',
    };
    const mimeType = mimeTypeMap[extension] || 'image/png';
    const base64 = Buffer.from(buffer).toString('base64');
    missingPlayerIcons.delete(basename(imagePath));

    return `data:${mimeType};base64,${base64}`;
  } catch (err) {
    const name = basename(imageFilenameOrPath);
    const details = playerIconErrorDetails(err);
    if (details.code === 'ENOENT') {
      if (
        !missingPlayerIcons.has(name) &&
        missingPlayerIcons.size < MAX_MISSING_ICON_WARNINGS
      ) {
        missingPlayerIcons.add(name);
        logger.warn(
          '[PlayerIcon] Custom image missing; using default marker:',
          name,
          details
        );
      }
    } else {
      logger.warn('Error reading player icon image:', name, details);
    }
    return null;
  }
};

// ============================================
// Profile Management Functions
// ============================================

/**
 * Get or create the Default if it doesn't exist
 */
const getOrCreateDefaultProfile = (): DashboardProfile => {
  const profiles =
    readData<Record<string, DashboardProfile>>(PROFILES_KEY) || {};

  if (!profiles['default']) {
    profiles['default'] = {
      id: 'default',
      name: 'Default',
      createdAt: new Date().toISOString(),
      lastModified: new Date().toISOString(),
    };
    writeData(PROFILES_KEY, profiles);
  }

  return profiles['default'];
};

/**
 * List all available profiles
 */
export const listProfiles = (): DashboardProfile[] => {
  const profiles = readData<Record<string, DashboardProfile>>(PROFILES_KEY);
  if (!profiles) {
    getOrCreateDefaultProfile();
    return [getOrCreateDefaultProfile()];
  }

  return Object.values(profiles);
};

/**
 * Get a specific profile by ID
 */
export const getProfile = (profileId: string): DashboardProfile | null => {
  const profiles = readData<Record<string, DashboardProfile>>(PROFILES_KEY);
  if (!profiles) {
    return profileId === 'default' ? getOrCreateDefaultProfile() : null;
  }

  return profiles[profileId] || null;
};

/**
 * Create a new profile with a given name
 */
export const createProfile = (name: string): DashboardProfile => {
  const profiles =
    readData<Record<string, DashboardProfile>>(PROFILES_KEY) || {};
  const profileId = randomUUID();

  const newProfile: DashboardProfile = {
    id: profileId,
    name,
    createdAt: new Date().toISOString(),
    lastModified: new Date().toISOString(),
  };

  profiles[profileId] = newProfile;
  writeData(PROFILES_KEY, profiles);

  saveDashboard(profileId, { ...defaultDashboard });

  return newProfile;
};

/**
 * Delete a profile and its associated dashboard
 */
export const deleteProfile = async (profileId: string): Promise<void> => {
  if (profileId === 'default') throw new Error('Cannot delete the Default');

  let switchedToDefault = false;
  await commitConfigChange(
    (contents) => {
      const profiles = {
        ...(contents[PROFILES_KEY] as Record<string, DashboardProfile>),
      };
      const dashboards = {
        ...(contents[DASHBOARDS_KEY] as Record<string, DashboardLayout>),
      };
      Reflect.deleteProperty(profiles, profileId);
      Reflect.deleteProperty(dashboards, profileId);
      return {
        ...contents,
        [PROFILES_KEY]: profiles,
        [DASHBOARDS_KEY]: dashboards,
        [CURRENT_PROFILE_KEY]:
          contents[CURRENT_PROFILE_KEY] === profileId
            ? 'default'
            : contents[CURRENT_PROFILE_KEY],
      };
    },
    () => {
      switchedToDefault = getCurrentProfileId() === profileId;
      if (switchedToDefault) emitBeforeProfileChange();
    }
  );
  emitDashboardsSaved();
  if (switchedToDefault && getCurrentProfileId() === 'default') {
    const dashboard = getDashboard('default');
    if (dashboard) emitDashboardUpdated(dashboard);
  }
};

/**
 * Update profile theme settings
 */
export const updateProfileTheme = (
  profileId: string,
  themeSettings?: DashboardProfile['themeSettings']
): void => {
  logger.info(
    '[updateProfileTheme] Updating profile:',
    profileId,
    'with themeSettings:',
    themeSettings
  );
  const profiles = readData<Record<string, DashboardProfile>>(PROFILES_KEY);
  if (!profiles || !profiles[profileId]) {
    throw new Error(`Profile ${profileId} not found`);
  }

  profiles[profileId] = {
    ...profiles[profileId],
    themeSettings,
    lastModified: new Date().toISOString(),
  };

  writeData(PROFILES_KEY, profiles);
  logger.info('[updateProfileTheme] Saved profile, checking if current...');

  const currentProfileId = getCurrentProfileId();
  logger.info(
    '[updateProfileTheme] Current profile ID:',
    currentProfileId,
    'Updated profile ID:',
    profileId
  );
  if (profileId === currentProfileId) {
    const dashboard = getDashboard(profileId);
    logger.info(
      '[updateProfileTheme] This is the current profile, emitting dashboard update'
    );
    if (dashboard) {
      emitDashboardUpdated(dashboard);
      logger.info('[updateProfileTheme] Dashboard update emitted');
    } else {
      logger.info('[updateProfileTheme] No dashboard found for profile');
    }
  } else {
    logger.info('[updateProfileTheme] Not the current profile, skipping emit');
  }
};
/**
 * Clone an existing profile and its dashboard configuration
 */
export const cloneProfile = (sourceProfileId: string): DashboardProfile => {
  const sourceProfile = getProfile(sourceProfileId);
  if (!sourceProfile) {
    throw new Error(`Profile ${sourceProfileId} not found`);
  }

  const profileId = randomUUID();
  const clonedName = `${sourceProfile.name} - cloned`;

  const profiles =
    readData<Record<string, DashboardProfile>>(PROFILES_KEY) || {};

  const newProfile: DashboardProfile = {
    id: profileId,
    name: clonedName,
    createdAt: new Date().toISOString(),
    lastModified: new Date().toISOString(),
    themeSettings: sourceProfile.themeSettings
      ? { ...sourceProfile.themeSettings }
      : undefined,
    ...(sourceProfile.league ? { league: { ...sourceProfile.league } } : {}),
  };

  profiles[profileId] = newProfile;
  writeData(PROFILES_KEY, profiles);

  const sourceDashboard = getDashboard(sourceProfileId) || defaultDashboard;
  saveDashboard(profileId, structuredClone(sourceDashboard));

  return newProfile;
};

export const renameProfile = (profileId: string, newName: string): void => {
  const profiles = readData<Record<string, DashboardProfile>>(PROFILES_KEY);
  if (!profiles || !profiles[profileId]) {
    throw new Error(`Profile ${profileId} not found`);
  }

  profiles[profileId] = {
    ...profiles[profileId],
    name: newName,
    lastModified: new Date().toISOString(),
  };

  writeData(PROFILES_KEY, profiles);
};

export const getProfileLeague = (
  profileId: string
): ProfileLeague | undefined =>
  normalizeProfileLeague(getProfile(profileId)?.league);

export const saveProfileLeague = async (
  profileId: string,
  league: ProfileLeague
): Promise<void> => {
  const profiles = readData<Record<string, DashboardProfile>>(PROFILES_KEY);
  if (!profiles || !profiles[profileId]) {
    throw new Error(`Profile ${profileId} not found`);
  }
  await writeDataAsync(PROFILES_KEY, {
    ...profiles,
    [profileId]: { ...profiles[profileId], league: { ...league } },
  });
};

/**
 * Get the currently active profile ID
 */
export const getCurrentProfileId = (): string => {
  const currentProfileId = readData<string>(CURRENT_PROFILE_KEY);
  if (!currentProfileId) {
    getOrCreateDefaultProfile();
    // Use silent mode to avoid emitting events during initialization
    setCurrentProfile('default', true);
    return 'default';
  }
  return currentProfileId;
};

/**
 * Set the current active profile
 * @param profileId - The profile ID to set as current
 * @param silent - If true, don't emit dashboard update events (used during initialization)
 */
export const setCurrentProfile = (
  profileId: string,
  silent = false
): void | Promise<void> => {
  if (!getProfile(profileId)) throw new Error(`Profile ${profileId} not found`);
  if (silent) {
    if (readData<string>(CURRENT_PROFILE_KEY) !== profileId)
      emitBeforeProfileChange();
    writeData(CURRENT_PROFILE_KEY, profileId);
    return;
  }
  return switchProfile(profileId);
};

let requestedProfile: { id: string } | undefined;
export const getRequestedProfileId = () =>
  requestedProfile?.id ?? getCurrentProfileId();

async function switchProfile(profileId: string) {
  const request = { id: profileId };
  requestedProfile = request;
  try {
    let source: DashboardLayout | undefined;
    let filled: DashboardLayout | undefined;
    await commitConfigChange(
      (contents) => {
        const profiles = contents[PROFILES_KEY] as Record<
          string,
          DashboardProfile
        >;
        if (!profiles?.[profileId])
          throw new Error(`Profile ${profileId} not found`);
        const dashboards = contents[DASHBOARDS_KEY] as
          Record<string, DashboardLayout> | undefined;
        const dashboard = dashboards?.[profileId];
        if (dashboard && dashboard !== source) {
          source = dashboard;
          try {
            filled = withDashboardDefaults(dashboard);
          } catch (error) {
            logger.warn(
              '[setCurrentProfile] Could not fill in defaults for profile:',
              profileId,
              error
            );
            filled = dashboard;
          }
        }
        return {
          ...contents,
          [CURRENT_PROFILE_KEY]: profileId,
          ...(dashboard && filled
            ? { [DASHBOARDS_KEY]: { ...dashboards, [profileId]: filled } }
            : {}),
        };
      },
      () => {
        if (getCurrentProfileId() !== profileId) emitBeforeProfileChange();
      }
    );
    emitDashboardUpdated(getDashboard(profileId) ?? defaultDashboard);
  } finally {
    if (requestedProfile === request) requestedProfile = undefined;
  }
}
