import { afterEach, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { mainLanguage } from './i18n/mainLanguage';
import type { KeybindingManager } from './keybindingManager';
import type { OverlayManager } from './overlayManager';
import { setupTaskbar } from './setupTaskbar';

const menus = vi.hoisted(() => {
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://localhost');
  return { shown: [] as string[][] };
});

vi.mock('electron', () => ({
  nativeImage: { createFromPath: vi.fn() },
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) =>
      template.map(({ label }) => label),
  },
  Tray: class {
    setToolTip = vi.fn();
    on = vi.fn();
    setContextMenu = (labels: string[]) => menus.shown.push(labels);
  },
}));

afterEach(() => mainLanguage.setLanguage('en'));

it('makes the tray menu again in a new language', async () => {
  setupTaskbar(
    {} as OverlayManager,
    {
      getBindings: () => ({
        'toggle-edit-mode': { accelerator: 'F6' },
        'save-telemetry': { accelerator: 'F7' },
      }),
    } as unknown as KeybindingManager
  );
  expect(menus.shown).toHaveLength(1);
  expect(menus.shown[0]).toContain('Quit');
  expect(menus.shown[0].join()).toContain('F6');

  await mainLanguage.setLanguage('en-XA');
  expect(menus.shown).toHaveLength(2);
  expect(menus.shown[1]).not.toContain('Quit');
  expect(menus.shown[1].join()).toContain('F6');
});
