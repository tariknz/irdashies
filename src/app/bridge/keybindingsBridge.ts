import { ipcMain, webContents } from 'electron';
import type {
  KeybindingActionId,
  KeybindingUpdateResult,
} from '@irdashies/types';
import { DEFAULT_KEYBINDINGS } from '@irdashies/types';
import {
  isGamepadBinding,
  isValidWidgetToggleActionId,
  parseGamepadTokens,
} from '@irdashies/shared';
import {
  getKeybindings,
  findKeybindingConflict,
  KeybindingConflictError,
  updateKeybinding,
  resetKeybinding,
  resetAllKeybindings,
  persistKeybindingMigrations,
} from '../storage/keybindings';
import { KeybindingManager } from '../keybindingManager';
import { rebuildTaskbarMenu } from '../setupTaskbar';
import logger from '../logger';
import { saveConfigChange } from '../storage/configChange';

/** Throw if `actionId` is not a known static action or a valid widget toggle. */
function assertSupportedAction(actionId: unknown): void {
  if (typeof actionId !== 'string')
    throw new Error('Invalid keybinding action');
  const isStatic = Object.hasOwn(DEFAULT_KEYBINDINGS, actionId);
  if (!isStatic && !isValidWidgetToggleActionId(actionId)) {
    throw new Error(`"${actionId}" is not a supported keybinding action`);
  }
}

/**
 * Register the IPC handlers backing the keybindings settings UI: read/update/
 * reset bindings and the record-mode lifecycle that captures keyboard or gamepad
 * input for rebinding.
 */
export function setupKeybindingsBridge(
  keybindingManager: KeybindingManager
): void {
  persistKeybindingMigrations().catch((error) =>
    logger.warn('[Keybindings] Could not persist migrated bindings:', error)
  );

  ipcMain.handle('keybindings:registrationErrors', () =>
    keybindingManager.getRegistrationErrors()
  );

  ipcMain.handle('keybindings:get', () => {
    return getKeybindings();
  });

  // Each edit reads the entire map. Wait for rollback before deriving the
  // next map so a rejected shortcut cannot hitch a ride on a later save.
  let pending: Promise<void> | undefined;
  function serialize<T>(edit: () => T | Promise<T>): T | Promise<T> {
    const result = pending ? pending.then(edit) : edit();
    if (!(result instanceof Promise)) return result;
    const tail = result.then(
      () => undefined,
      () => undefined
    );
    pending = tail;
    void tail.then(() => {
      if (pending === tail) pending = undefined;
    });
    return result;
  }

  ipcMain.handle(
    'keybindings:update',
    (
      _,
      actionId: KeybindingActionId,
      accelerator: string,
      meta?: { label: string; description: string }
    ): KeybindingUpdateResult | Promise<KeybindingUpdateResult> =>
      serialize<KeybindingUpdateResult>(() => {
        try {
          assertSupportedAction(actionId);
          if (
            typeof accelerator !== 'string' ||
            (meta !== undefined &&
              (!meta ||
                typeof meta.label !== 'string' ||
                typeof meta.description !== 'string'))
          ) {
            throw new Error('Invalid keybinding arguments');
          }
          const usedBy = findKeybindingConflict(
            getKeybindings(),
            actionId,
            accelerator
          );
          if (usedBy) return { error: { reason: 'duplicate', usedBy } };
          if (accelerator) {
            if (isGamepadBinding(accelerator)) {
              if (!parseGamepadTokens(accelerator)) {
                return { error: { reason: 'invalidButton' } };
              }
            } else {
              const result = KeybindingManager.checkAccelerator(accelerator);
              if (result !== 'available') return { error: { reason: result } };
            }
          }

          return saveConfigChange(() =>
            updateKeybinding(actionId, accelerator, meta)
          ).then((result) => {
            keybindingManager.reloadBindings(result);
            rebuildTaskbarMenu();
            return result;
          });
        } catch (err) {
          if (err instanceof KeybindingConflictError)
            return { error: { reason: 'duplicate', usedBy: err.usedBy } };
          logger.error('Failed to update keybinding:', err);
          throw err;
        }
      })
  );

  ipcMain.handle('keybindings:reset', (_, actionId: KeybindingActionId) =>
    serialize(async () => {
      assertSupportedAction(actionId);
      const result = await saveConfigChange(() => resetKeybinding(actionId));
      keybindingManager.reloadBindings(result);
      rebuildTaskbarMenu();
      return result;
    })
  );

  ipcMain.handle('keybindings:resetAll', () =>
    serialize(async () => {
      const result = await saveConfigChange(resetAllKeybindings);
      keybindingManager.reloadBindings(result);
      rebuildTaskbarMenu();
      return result;
    })
  );

  ipcMain.handle('keybindings:startRecording', () => {
    // Free keyboard shortcuts so presses reach the settings window, and route
    // captured pad presses to the renderer instead of triggering actions.
    keybindingManager.unregisterAll();
    keybindingManager.startGamepadCapture((token) => {
      for (const wc of webContents.getAllWebContents()) {
        wc.send('keybindings:gamepadCaptured', token);
      }
    });
  });

  ipcMain.handle('keybindings:stopRecording', () => {
    keybindingManager.stopGamepadCapture();
    keybindingManager.registerAll();
  });
}
