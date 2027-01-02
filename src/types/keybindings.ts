/** Fixed, app-level actions with a factory default binding. */
export type StaticKeybindingActionId =
  | 'toggle-hide-ui'
  | 'toggle-edit-mode'
  | 'save-telemetry'
  | 'prev-profile'
  | 'next-profile'
  | 'radar-flip-pole-side'
  | 'gantry-back-to-program';

/**
 * Dynamic per-widget show/hide action, keyed by the widget instance id, e.g.
 * `toggle-widget:standings`. These have no factory default — they are bound by
 * the user and derived from the current dashboard's widget list.
 */
export type WidgetToggleActionId = `toggle-widget:${string}`;

/** Identifiers for every bindable action in the app */
export type KeybindingActionId =
  StaticKeybindingActionId | WidgetToggleActionId;

export interface KeybindingEntry {
  /**
   * The bound input. Either an Electron keyboard accelerator
   * (e.g. "Alt+H", "CommandOrControl+Shift+F6"), a single gamepad token
   * (e.g. "gamepad:btn0"), or a multi-button gamepad combo/chord — gamepad
   * tokens joined by '+' in sorted order (e.g. "gamepad:btn0+gamepad:btn5").
   * Use `isGamepadBinding` to tell them apart, `parseGamepadTokens` to split
   * a combo into its individual tokens.
   */
  accelerator: string;
  /** Human-readable label for the settings UI */
  label: string;
  /** Human-readable description */
  description: string;
  /** If true, this binding has not been modified from factory default */
  isDefault?: boolean;
}

export type KeybindingsMap = Record<KeybindingActionId, KeybindingEntry>;

/** Why a shortcut does not work. The settings page puts it into words. */
export interface KeybindingProblem {
  reason: keyof typeof KEYBINDING_MESSAGES;
  /** For a duplicate: the action that has the shortcut already. */
  usedBy?: { id: KeybindingActionId; label: string };
}

/** Runtime registration failures; omitted bindings have no error. Never persisted. */
export type KeybindingRegistrationErrors = Partial<
  Record<KeybindingActionId, KeybindingProblem>
>;

/** Keys of the settings translation file: the page shows them translated. */
export const KEYBINDING_MESSAGES = {
  invalid: 'keybindings.error.invalid',
  unavailable: 'keybindings.error.unavailable',
  error: 'keybindings.error.failed',
  duplicate: 'keybindings.error.duplicate',
  invalidButton: 'keybindings.error.invalidButton',
} as const;

export type KeybindingUpdateResult =
  KeybindingsMap | { error: KeybindingProblem };

/** Bridge methods exposed to the renderer for keybinding management */
export interface KeybindingsBridge {
  getKeybindings: () => Promise<KeybindingsMap>;
  getRegistrationErrors: () => Promise<KeybindingRegistrationErrors>;
  updateKeybinding: (
    actionId: KeybindingActionId,
    accelerator: string,
    /**
     * Friendly name + description, used when creating a binding for a dynamic
     * action (e.g. a widget toggle) that has no factory default entry.
     */
    meta?: { label: string; description: string }
  ) => Promise<KeybindingUpdateResult>;
  resetKeybinding: (actionId: KeybindingActionId) => Promise<KeybindingsMap>;
  resetAllKeybindings: () => Promise<KeybindingsMap>;
  /**
   * Temporarily unregister keyboard shortcuts (so key presses reach the
   * settings window) and put the gamepad into capture mode.
   */
  startRecording: () => Promise<void>;
  /** Re-register keyboard shortcuts and leave gamepad capture mode. */
  stopRecording: () => Promise<void>;
  /**
   * Subscribe to gamepad button presses captured while recording. The callback
   * receives a gamepad token (e.g. "gamepad:btn0"). Returns an unsubscribe fn.
   */
  onGamepadCaptured: (callback: (token: string) => void) => () => void;
}

/**
 * Bridge exposed only to the hidden WebHID host window. Forwards a controller
 * button transition (already encoded as a `gamepad:btn<N>` token) to the main
 * process: `down: true` on press, `false` on release. Releases let the main
 * process track which buttons and hat directions are held together for
 * combo (chord) bindings. `initial` marks the first edge seen for a control
 * since its device was opened, when its prior state was unknown.
 */
export interface GamepadHostBridge {
  sendButton: (token: string, down: boolean, initial: boolean) => void;
}

export const DEFAULT_KEYBINDINGS: KeybindingsMap = {
  'toggle-hide-ui': {
    accelerator: 'Alt+H',
    label: 'Hide / Show UI',
    description: 'Toggle visibility of all overlay windows',
    isDefault: true,
  },
  'toggle-edit-mode': {
    accelerator: 'F6',
    label: 'Edit Layout',
    description: 'Lock or unlock overlays for repositioning',
    isDefault: true,
  },
  'save-telemetry': {
    accelerator: 'F7',
    label: 'Save Telemetry',
    description: 'Capture current telemetry data and screenshots',
    isDefault: true,
  },
  'prev-profile': {
    accelerator: 'Alt+PageUp',
    label: 'Previous Profile',
    description: 'Switch to the previous configuration profile',
    isDefault: true,
  },
  'next-profile': {
    accelerator: 'Alt+PageDown',
    label: 'Next Profile',
    description: 'Switch to the next configuration profile',
    isDefault: true,
  },
  'radar-flip-pole-side': {
    accelerator: '',
    label: 'Radar: Flip Pole Side',
    description:
      'Swap the pole line side on the radar for the current track and remember it',
    isDefault: true,
  },
  'gantry-back-to-program': {
    accelerator: '',
    label: 'Gantry: Back to Program',
    description: 'Return the replay to live program after a cut-away',
    isDefault: true,
  },
};
