import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react';
import { KEYBINDING_MESSAGES } from '@irdashies/types';
import type {
  KeybindingActionId,
  KeybindingEntry,
  KeybindingProblem,
  KeybindingsMap,
  StaticKeybindingActionId,
} from '@irdashies/types';
import {
  isGamepadBinding,
  isWidgetToggleActionId,
  parseGamepadToken,
  parseGamepadTokens,
  widgetToggleActionId,
} from '@irdashies/shared';
import { useDashboard } from '@irdashies/context';
import logger from '@irdashies/utils/logger';
import { widgetEnglishLabel, widgetLabel } from '../menuItems';
import { compareMenuLabels } from '../menuLabelOrder';
import { useLanguage, useT, type Translate } from '@irdashies/i18n';

const HAT_DIRECTION_LABELS: Record<string, string> = {
  up: 'keybindings.direction.up',
  upright: 'keybindings.direction.upRight',
  right: 'keybindings.direction.right',
  downright: 'keybindings.direction.downRight',
  down: 'keybindings.direction.down',
  downleft: 'keybindings.direction.downLeft',
  left: 'keybindings.direction.left',
  upleft: 'keybindings.direction.upLeft',
};

/** The names of Electron's keys; letters, digits and F keys stay as they are. */
const KEY_LABELS: Record<string, string | undefined> = {
  Alt: 'keybindings.key.alt',
  Shift: 'keybindings.key.shift',
  Space: 'keybindings.key.space',
  Plus: 'keybindings.key.plus',
  Delete: 'keybindings.key.delete',
  Insert: 'keybindings.key.insert',
  Home: 'keybindings.key.home',
  End: 'keybindings.key.end',
  PageUp: 'keybindings.key.pageUp',
  PageDown: 'keybindings.key.pageDown',
  Escape: 'keybindings.key.escape',
  Return: 'keybindings.key.enter',
  Tab: 'keybindings.key.tab',
  Backspace: 'keybindings.key.backspace',
  Up: 'keybindings.direction.up',
  Down: 'keybindings.direction.down',
  Left: 'keybindings.direction.left',
  Right: 'keybindings.direction.right',
};

/** The key bindings file keeps English names, so these come by action. */
const ACTION_TEXTS: Record<StaticKeybindingActionId, string> = {
  'toggle-hide-ui': 'keybindings.action.toggleUi',
  'toggle-edit-mode': 'keybindings.action.editLayout',
  'save-telemetry': 'keybindings.action.saveTelemetry',
  'prev-profile': 'keybindings.action.previousProfile',
  'next-profile': 'keybindings.action.nextProfile',
  'gantry-back-to-program': 'keybindings.action.backToProgram',
  'radar-flip-pole-side': 'keybindings.action.flipPoleSide',
};

/** Format a gamepad control id ("btn5", "hat0_up") into a human label. */
function formatGamepadControl(control: string, t: Translate): string {
  const button = /^btn(\d+)$/.exec(control);
  if (button) return t('keybindings.controller.button', { button: button[1] });

  const hat = /^hat(\d+)_([a-z]+)$/.exec(control);
  if (hat) {
    const label = HAT_DIRECTION_LABELS[hat[2]];
    const direction = label ? t(label) : hat[2];
    // Hat 0 is the d-pad on every controller seen so far; name it as such.
    return hat[1] === '0'
      ? t('keybindings.controller.dPad', { direction })
      : t('keybindings.controller.hat', { hat: hat[1], direction });
  }

  return control;
}

/**
 * Formats a gamepad token for display, prefixed with the device name when known
 * and falling back to "Pad" otherwise, e.g.
 *   "gamepad:Logitech%20G29:btn5" -> "Logitech G29: Button 5"
 *   "gamepad:btn5"                -> "Pad: Button 5"
 *   "gamepad:hat0_up"             -> "Pad: D-pad Up"
 */
function formatGamepadToken(token: string, t: Translate): string {
  const parsed = parseGamepadToken(token);
  if (!parsed) return t('keybindings.controller.unknown');

  const prefix = parsed.device || t('keybindings.controller.fallbackName');
  return `${prefix}: ${formatGamepadControl(parsed.button, t)}`;
}

// Every modifier KeyboardEvent.key value (W3C UI Events). A bare modifier press
// can't be a main key, and none are valid standalone Electron accelerators.
const MODIFIER_KEYS = new Set([
  'Alt',
  'AltGraph',
  'CapsLock',
  'Control',
  'Fn',
  'FnLock',
  'Hyper',
  'Meta',
  'NumLock',
  'ScrollLock',
  'Shift',
  'Super',
  'Symbol',
  'SymbolLock',
]);

/**
 * Maps a browser KeyboardEvent into an Electron accelerator string.
 * Returns null if only modifier keys are pressed (waiting for a main key).
 */
function keyEventToAccelerator(e: KeyboardEvent): string | null {
  const parts: string[] = [];

  if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');

  // Ignore standalone modifier presses
  if (MODIFIER_KEYS.has(e.key)) {
    return null;
  }

  const keyMap: Record<string, string> = {
    ' ': 'Space',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    '+': 'Plus',
    Delete: 'Delete',
    Insert: 'Insert',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Escape: 'Escape',
    Enter: 'Return',
    Tab: 'Tab',
    Backspace: 'Backspace',
  };

  let key = keyMap[e.key] ?? e.key;

  // Function keys are fine as-is (F1-F24)
  if (/^F\d{1,2}$/.test(key)) {
    // Already correct
  } else if (key.length === 1) {
    // Single character keys — uppercase for accelerator
    key = key.toUpperCase();
  }

  parts.push(key);
  return parts.join('+');
}

/**
 * Formats an accelerator string for display, e.g. "CommandOrControl" -> "Ctrl".
 * A gamepad combo (chord) renders each button joined by " + ", e.g.
 * "Pad: Button 0 + Pad: Button 5".
 */
function formatAccelerator(accelerator: string, t: Translate): string {
  if (isGamepadBinding(accelerator)) {
    const tokens = parseGamepadTokens(accelerator);
    if (tokens)
      return tokens.map((token) => formatGamepadToken(token, t)).join(' + ');
    return formatGamepadToken(accelerator, t);
  }

  const isMac =
    typeof navigator !== 'undefined' &&
    navigator.platform.toUpperCase().includes('MAC');

  return accelerator
    .split('+')
    .map((part) => {
      switch (part) {
        case 'CommandOrControl':
          return isMac ? t('keybindings.key.cmd') : t('keybindings.key.ctrl');
        case 'Control':
          return t('keybindings.key.ctrl');
        case 'Meta':
          return isMac ? t('keybindings.key.cmd') : t('keybindings.key.win');
        default:
          return KEY_LABELS[part] ? t(KEY_LABELS[part]) : part;
      }
    })
    .join(' + ');
}

/** The name of an action; `savedLabel` is the English one in its file. */
const actionLabel = (
  id: KeybindingActionId,
  savedLabel: string,
  t: Translate
): string => {
  if (!isWidgetToggleActionId(id)) {
    const texts = ACTION_TEXTS[id as StaticKeybindingActionId];
    return texts ? t(`${texts}.label`) : savedLabel;
  }
  const widgetId = id.slice(id.indexOf(':') + 1);
  const label = widgetLabel(widgetId, t);
  return label === widgetId ? savedLabel : label;
};

const problemText = ({ reason, usedBy }: KeybindingProblem, t: Translate) =>
  t(KEYBINDING_MESSAGES[reason], {
    action: usedBy && actionLabel(usedBy.id, usedBy.label, t),
  });

interface KeyRecorderProps {
  actionId: KeybindingActionId;
  entry: KeybindingEntry;
  /** The action's name in the user's language. */
  label: string;
  onUpdated: (bindings: KeybindingsMap) => void;
}

const KeyRecorder = ({
  actionId,
  entry,
  label,
  onUpdated,
}: KeyRecorderProps) => {
  const t = useT('settings');
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registrationError, setRegistrationError] =
    useState<KeybindingProblem>();
  const refreshRegistrationError = useCallback(() => {
    window.keybindingsBridge
      ?.getRegistrationErrors?.()
      .then((errors) => setRegistrationError(errors[actionId]))
      .catch((err: unknown) =>
        logger.error('Failed to load shortcut registration status:', err)
      );
  }, [actionId]);
  useEffect(refreshRegistrationError, [refreshRegistrationError, entry]);
  const recorderRef = useRef<HTMLButtonElement>(null);
  // First input (key or pad) during recording wins; later ones are ignored until
  // recording restarts. Guards the async gap before listeners are torn down.
  const bindingInProgressRef = useRef(false);
  // Read the latest label/description at bind time without re-running the
  // recording effect when the (possibly freshly-synthesized) entry changes.
  const entryRef = useRef(entry);
  useEffect(() => {
    entryRef.current = entry;
  }, [entry]);

  const stopRecording = useCallback(async () => {
    setRecording(false);
    bindingInProgressRef.current = false;
    await window.keybindingsBridge?.stopRecording();
    refreshRegistrationError();
  }, [refreshRegistrationError]);

  useEffect(() => {
    if (!recording) return;

    // Persist whichever input arrives first — a key combo or a controller button.
    const applyBinding = async (accelerator: string) => {
      // check-then-set is atomic (no await between); blocks a second concurrent input.
      if (bindingInProgressRef.current) return;
      bindingInProgressRef.current = true;
      try {
        const result = await window.keybindingsBridge.updateKeybinding(
          actionId,
          accelerator,
          {
            label: entryRef.current.label,
            description: entryRef.current.description,
          }
        );
        if ('error' in result) {
          setError(
            `${formatAccelerator(accelerator, t)}: ${problemText(result.error, t)}`
          );
        } else {
          setError(null);
          onUpdated(result);
        }
      } catch (err) {
        logger.error('Failed to set keybinding:', err);
        setError(t('keybindings.setError'));
      }
      await stopRecording();
    };

    const handleKeyDown = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Escape cancels recording
      if (e.key === 'Escape') {
        await stopRecording();
        return;
      }

      const accelerator = keyEventToAccelerator(e);
      if (!accelerator) return; // Only modifiers pressed, keep waiting

      await applyBinding(accelerator);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    // Controllers have no focus/DOM events; the main process captures pad
    // presses via the WebHID host and forwards the token here while recording.
    const unsubscribeGamepad = window.keybindingsBridge?.onGamepadCaptured(
      (token) => {
        void applyBinding(token);
      }
    );

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      unsubscribeGamepad?.();
    };
  }, [recording, actionId, onUpdated, stopRecording, t]);

  // Click outside cancels recording
  useEffect(() => {
    if (!recording) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (
        recorderRef.current &&
        !recorderRef.current.contains(e.target as Node)
      ) {
        stopRecording();
      }
    };

    // Delay so the click that started recording doesn't immediately cancel
    const timer = setTimeout(() => {
      window.addEventListener('mousedown', handleClickOutside);
    }, 100);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousedown', handleClickOutside);
    };
  }, [recording, stopRecording]);

  const startRecording = async () => {
    setError(null);
    await window.keybindingsBridge?.startRecording();
    setRecording(true);
  };

  const handleReset = async () => {
    try {
      const result = await window.keybindingsBridge.resetKeybinding(actionId);
      setError(null);
      onUpdated(result);
      refreshRegistrationError();
    } catch (err) {
      logger.error('Failed to reset keybinding:', err);
    }
  };

  return (
    <div className="flex max-w-[280px] shrink-0 flex-wrap items-center justify-end gap-2">
      <button
        ref={recorderRef}
        aria-label={t('keybindings.changeShortcut.ariaLabel', {
          action: label,
        })}
        type="button"
        onClick={recording ? undefined : startRecording}
        className={[
          'px-3 py-1.5 rounded text-sm font-mono min-w-[120px] text-center transition-all cursor-pointer',
          recording
            ? 'bg-accent-600/30 border border-accent-400 text-accent-300 animate-pulse'
            : 'bg-slate-700 border border-settings-boundary text-white hover:bg-settings-hover',
        ].join(' ')}
      >
        {recording
          ? t('keybindings.pressKeys')
          : entry.accelerator
            ? formatAccelerator(entry.accelerator, t)
            : t('keybindings.notSet')}
      </button>
      {!entry.isDefault && (
        <button
          type="button"
          onClick={handleReset}
          className="p-1 text-slate-400 hover:text-white transition-colors cursor-pointer"
          title={t('keybindings.resetToDefault')}
        >
          <ArrowCounterClockwiseIcon size={14} />
        </button>
      )}
      {!recording && (error || registrationError) && (
        <span
          role="status"
          className="basis-full text-right text-xs text-amber-300"
        >
          {error || (registrationError && problemText(registrationError, t))}
        </span>
      )}
    </div>
  );
};

interface BindingRowProps {
  actionId: KeybindingActionId;
  entry: KeybindingEntry;
  /** The widget a show/hide action belongs to. */
  widgetType?: string;
  onUpdated: (bindings: KeybindingsMap) => void;
}

export const BindingRow = ({
  actionId,
  entry,
  widgetType,
  onUpdated,
}: BindingRowProps) => {
  const t = useT('settings');
  const action = isWidgetToggleActionId(actionId)
    ? undefined
    : ACTION_TEXTS[actionId as StaticKeybindingActionId];
  const widget = widgetType && widgetLabel(widgetType, t);
  const label = action ? t(`${action}.label`) : widget || entry.label;
  const description = action
    ? t(`${action}.description`)
    : widget
      ? t('keybindings.widgetVisibility.action', { widget })
      : entry.description;
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 rounded bg-slate-700/50 hover:bg-slate-700/70 transition-colors">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-white">{label}</span>
        <span className="text-xs text-slate-400">{description}</span>
      </div>
      <KeyRecorder
        actionId={actionId}
        entry={entry}
        label={label}
        onUpdated={onUpdated}
      />
    </div>
  );
};

export const KeybindingsSettings = () => {
  const t = useT('settings');
  const language = useLanguage();
  const [bindings, setBindings] = useState<KeybindingsMap | null>(null);
  const { currentDashboard } = useDashboard();

  useEffect(() => {
    window.keybindingsBridge?.getKeybindings().then(setBindings);
  }, []);

  const handleResetAll = async () => {
    try {
      const result = await window.keybindingsBridge.resetAllKeybindings();
      setBindings(result);
    } catch (err) {
      logger.error('Failed to reset all keybindings:', err);
    }
  };

  if (!bindings) {
    return <>{t('common:action.loading')}</>;
  }

  // The stored map may also contain dynamic widget toggles; the static section
  // only shows the fixed app-level actions.
  const staticActionIds = (
    Object.keys(bindings) as KeybindingActionId[]
  ).filter((id) => !isWidgetToggleActionId(id));

  // One bindable show/hide toggle per widget instance in the current dashboard.
  // Derived live, so newly-added widgets automatically appear with no defaults.
  // Ordered as in the settings menu.
  const widgets = (currentDashboard?.widgets ?? [])
    .map((widget) => ({
      id: widget.id,
      type: widget.type ?? widget.id,
      label: widgetLabel(widget.type ?? widget.id, t),
    }))
    .sort((a, b) => compareMenuLabels(a.label, b.label, language));

  return (
    <div className="flex flex-col h-full">
      <div className="flex-none border-b border-slate-700 px-1 pb-5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="mb-1 text-xl font-semibold tracking-tight text-white">
              {t('keybindings.title')}
            </h2>
            <p className="text-slate-400 text-sm">
              {t('keybindings.description')}
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetAll}
            className="min-h-9 rounded-md border border-settings-boundary bg-slate-800 px-3 py-1.5 text-sm text-slate-200 transition-colors hover:border-accent-400 cursor-pointer whitespace-nowrap"
          >
            {t('keybindings.resetAll')}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 mt-4">
        <div className="flex flex-col gap-1">
          {staticActionIds.map((actionId) => (
            <BindingRow
              key={actionId}
              actionId={actionId}
              entry={bindings[actionId]}
              onUpdated={setBindings}
            />
          ))}
        </div>

        {widgets.length > 0 && (
          <>
            <h3 className="text-sm font-semibold text-slate-300 mt-6 mb-2 px-1">
              {t('keybindings.widgetVisibility.title')}
            </h3>
            <p className="text-xs text-slate-400 mb-2 px-1">
              {t('keybindings.widgetVisibility.description')}
            </p>
            <div className="flex flex-col gap-1">
              {widgets.map((widget) => {
                const actionId = widgetToggleActionId(widget.id);
                // Saved with the binding, so in English.
                const name = widgetEnglishLabel(widget.type);
                const entry: KeybindingEntry = bindings[actionId] ?? {
                  accelerator: '',
                  label: name,
                  // eslint-disable-next-line architecture/translated-ui-text
                  description: `Show / hide the ${name} widget`,
                  isDefault: true,
                };
                return (
                  <BindingRow
                    key={actionId}
                    actionId={actionId}
                    entry={entry}
                    widgetType={widget.type}
                    onUpdated={setBindings}
                  />
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
