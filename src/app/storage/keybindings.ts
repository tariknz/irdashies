import type {
  KeybindingActionId,
  KeybindingProblem,
  KeybindingsMap,
} from '@irdashies/types';
import { DEFAULT_KEYBINDINGS } from '@irdashies/types';
import {
  isGamepadBinding,
  isValidWidgetToggleActionId,
} from '@irdashies/shared';
import { readData, writeData, writeDataAsync } from './storage';
import { migrateLegacyStreamChatKeybindings } from './streamChatMigration';

const STORAGE_KEY = 'keybindings';

export function getKeybindings(): KeybindingsMap {
  const stored = readData<Partial<KeybindingsMap>>(
    STORAGE_KEY,
    undefined,
    () => DEFAULT_KEYBINDINGS
  );
  if (!stored) {
    writeData(STORAGE_KEY, DEFAULT_KEYBINDINGS);
    return { ...DEFAULT_KEYBINDINGS };
  }

  // Widgets renamed in a release must move their toggle binding first, or it
  // keeps targeting an id no widget has. Reading never writes: the migrated
  // map is persisted by persistKeybindingMigrations, or by the next save.
  const migrated = migrateLegacyStreamChatKeybindings(stored);

  // Merge with defaults so new actions added in future versions are included
  const merged: KeybindingsMap = { ...DEFAULT_KEYBINDINGS };
  for (const key of Object.keys(migrated) as KeybindingActionId[]) {
    const entry = migrated[key];
    if (!entry) continue;
    // Keep stored overrides of known static actions, plus any well-formed
    // dynamic per-widget toggles (which have no factory default to merge
    // against). Malformed `toggle-widget:` keys (empty id) are dropped.
    if (key in merged || isValidWidgetToggleActionId(key)) {
      merged[key] = entry;
    }
  }
  return merged;
}

/** Writes legacy-id migrations of the stored bindings back to disk, async. */
export async function persistKeybindingMigrations(): Promise<void> {
  const stored = readData<Partial<KeybindingsMap>>(STORAGE_KEY);
  if (!stored) return;
  const migrated = migrateLegacyStreamChatKeybindings(stored);
  if (migrated !== stored) await writeDataAsync(STORAGE_KEY, migrated);
}

export function saveKeybindings(bindings: KeybindingsMap): void {
  writeData(STORAGE_KEY, bindings);
}

/** Compare Electron aliases without treating normalization as syntax validation. */
function normalizeKeyboardAccelerator(
  accelerator: string,
  isMac: boolean
): string {
  const aliases: Record<string, string> = {
    commandorcontrol: isMac ? 'command' : 'control',
    cmdorctrl: isMac ? 'command' : 'control',
    cmd: 'command',
    ctrl: 'control',
    option: 'alt',
    // Electron parses these as VKEY_COMMAND on every platform.
    super: 'command',
    meta: 'command',
    esc: 'escape',
    return: 'enter',
  };
  return accelerator
    .toLowerCase()
    .split('+')
    .map((part) => aliases[part] ?? part)
    .sort()
    .join('+');
}

type KeybindingOwner = NonNullable<KeybindingProblem['usedBy']>;

export class KeybindingConflictError extends Error {
  constructor(readonly usedBy: KeybindingOwner) {
    super(`Shortcut already bound to "${usedBy.label}" in irDashies.`);
  }
}

/** Find app-owned duplicates before attempting an OS registration. */
export function findKeybindingConflict(
  bindings: Partial<KeybindingsMap>,
  actionId: KeybindingActionId,
  accelerator: string
): KeybindingOwner | undefined {
  if (!accelerator) return;
  const normalize = (value: string) =>
    isGamepadBinding(value)
      ? value
      : normalizeKeyboardAccelerator(value, process.platform === 'darwin');
  const owner = Object.entries(bindings).find(
    ([id, entry]) =>
      entry &&
      id !== actionId &&
      normalize(entry.accelerator) === normalize(accelerator)
  );
  return (
    owner && {
      id: owner[0] as KeybindingActionId,
      label: owner[1]?.label ?? '',
    }
  );
}

export function updateKeybinding(
  actionId: KeybindingActionId,
  accelerator: string,
  meta?: { label: string; description: string }
): KeybindingsMap {
  const bindings = getKeybindings();

  const conflict = findKeybindingConflict(bindings, actionId, accelerator);
  if (conflict) throw new KeybindingConflictError(conflict);

  const factory =
    DEFAULT_KEYBINDINGS[actionId as keyof typeof DEFAULT_KEYBINDINGS];

  // Dynamic (widget) bindings have no factory default: unbinding removes the
  // entry entirely so storage doesn't accumulate empty bindings.
  if (!factory && !accelerator) {
    return removeBinding(bindings, actionId);
  }

  const existing = bindings[actionId];
  bindings[actionId] = {
    accelerator,
    label: existing?.label ?? meta?.label ?? actionId,
    description: existing?.description ?? meta?.description ?? '',
    // For static actions, "default" means the factory accelerator. For dynamic
    // actions there is no factory binding, so unbound (empty) is the default.
    isDefault: factory
      ? accelerator === factory.accelerator
      : accelerator === '',
  };
  saveKeybindings(bindings);
  return bindings;
}

export function resetKeybinding(actionId: KeybindingActionId): KeybindingsMap {
  const bindings = getKeybindings();
  const factory =
    DEFAULT_KEYBINDINGS[actionId as keyof typeof DEFAULT_KEYBINDINGS];
  if (!factory) {
    // Dynamic action: resetting means unbinding (no factory binding exists).
    return removeBinding(bindings, actionId);
  }
  bindings[actionId] = { ...factory };
  saveKeybindings(bindings);
  return bindings;
}

/** Persist and return `bindings` with `actionId` removed. */
function removeBinding(
  bindings: KeybindingsMap,
  actionId: KeybindingActionId
): KeybindingsMap {
  const next = Object.fromEntries(
    Object.entries(bindings).filter(([id]) => id !== actionId)
  ) as KeybindingsMap;
  saveKeybindings(next);
  return next;
}

export function resetAllKeybindings(): KeybindingsMap {
  const bindings = { ...DEFAULT_KEYBINDINGS };
  saveKeybindings(bindings);
  return bindings;
}
