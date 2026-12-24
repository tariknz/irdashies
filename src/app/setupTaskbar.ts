import { nativeImage, Tray, Menu } from 'electron';
import { OverlayManager } from './overlayManager';
import { KeybindingManager } from './keybindingManager';
import { mainLanguage, mainText } from './i18n/mainLanguage';
import path from 'node:path';

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string;

const isDev = !!MAIN_WINDOW_VITE_DEV_SERVER_URL;

function getIconPath(): string {
  const basePath = isDev
    ? path.join(__dirname, '../../docs/assets/icons')
    : path.join(process.resourcesPath, 'icons');

  return path.join(basePath, 'logo-tray.png');
}

class Taskbar {
  private tray: Tray;

  constructor(
    private overlayManager: OverlayManager,
    private keybindingManager: KeybindingManager
  ) {
    this.tray = this.createTray();
    this.buildContextMenu();
  }

  private createTray(): Tray {
    const iconPath = getIconPath();
    const icon = nativeImage.createFromPath(iconPath);

    const tray = new Tray(icon);
    tray.setToolTip('irDashies');

    tray.on('click', () => {
      this.overlayManager.focusSettingsWindow();
    });

    return tray;
  }

  public buildContextMenu(): void {
    const t = mainText();
    const bindings = this.keybindingManager.getBindings();

    const contextMenu = Menu.buildFromTemplate([
      {
        label: t('tray.settings'),
        click: () => {
          this.overlayManager.focusSettingsWindow();
        },
      },
      {
        label: t('tray.lock', {
          accelerator: bindings['toggle-edit-mode'].accelerator,
        }),
        click: () => {
          this.overlayManager.toggleLockOverlays();
        },
      },
      {
        label: t('tray.saveTelemetry', {
          accelerator: bindings['save-telemetry'].accelerator,
        }),
        click: () => {
          this.keybindingManager.triggerAction('save-telemetry');
        },
      },
      {
        label: t('tray.quit'),
        click: () => {
          this.overlayManager.quitApp();
        },
      },
    ]);

    this.tray.setContextMenu(contextMenu);
  }
}

let taskbarInstance: Taskbar | undefined;
// Electron cannot relabel a menu, so a new language makes a new one.
mainLanguage.subscribe(() => rebuildTaskbarMenu());

export const setupTaskbar = (
  overlayManager: OverlayManager,
  keybindingManager: KeybindingManager
) => {
  taskbarInstance = new Taskbar(overlayManager, keybindingManager);
};

export const rebuildTaskbarMenu = () => {
  taskbarInstance?.buildContextMenu();
};
