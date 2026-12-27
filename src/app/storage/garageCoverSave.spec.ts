import { describe, expect, it, vi } from 'vitest';

const fs = vi.hoisted(() => {
  const events: string[] = [];
  const pendingWrites: (() => void)[] = [];
  return {
    events,
    pendingWrites,
    writeFile: vi.fn(
      (path: string) =>
        new Promise<void>((resolve) => {
          events.push(`write ${path.split(/[\\/]/).pop()}`);
          pendingWrites.push(resolve);
        })
    ),
    readdir: vi.fn(async () => {
      events.push('cleanup');
      return [] as string[];
    }),
  };
});

vi.mock('node:fs/promises', () => ({
  writeFile: fs.writeFile,
  readdir: fs.readdir,
  mkdir: vi.fn(async () => undefined),
  stat: vi.fn(async () => ({ mtimeMs: 0 })),
  unlink: vi.fn(async () => undefined),
  readFile: vi.fn(),
  rename: vi.fn(),
}));
vi.mock('electron', () => ({ app: { getPath: () => 'C:/userData' } }));
vi.mock('./storage', () => ({ readData: vi.fn(), writeData: vi.fn() }));
vi.mock('../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('./dashboardEvents', () => ({
  emitBeforeProfileChange: vi.fn(),
  emitDashboardUpdated: vi.fn(),
  emitDashboardsSaved: vi.fn(),
}));

import { saveGarageCoverImage } from './dashboards';

const png = (seed: number) =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, seed, seed, seed, seed]);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('saveGarageCoverImage', () => {
  it('finishes one save and its cleanup before the next one writes', async () => {
    const first = saveGarageCoverImage(png(1));
    const second = saveGarageCoverImage(png(2));
    await settle();

    expect(fs.events).toHaveLength(1);
    expect(fs.events[0]).toMatch(/^write custom-cover-[0-9a-f]{10}\.png$/);

    fs.pendingWrites.shift()?.();
    await first;
    await settle();

    expect(fs.events).toHaveLength(3);
    expect(fs.events[1]).toBe('cleanup');
    expect(fs.events[2]).toMatch(/^write custom-cover-[0-9a-f]{10}\.png$/);

    fs.pendingWrites.shift()?.();
    await second;
    expect(fs.events[3]).toBe('cleanup');
  });
});
