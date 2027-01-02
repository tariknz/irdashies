import { describe, expect, it } from 'vitest';
import type { DashboardLayout } from '@irdashies/types';
import {
  isHashedGarageCover,
  referencedGarageCovers,
  unusedGarageCovers,
} from './garageCoverCleanup';

const layout = { x: 0, y: 0, width: 1, height: 1 };
const dashboard = (...widgets: DashboardLayout['widgets']): DashboardLayout =>
  ({ widgets }) as DashboardLayout;

describe('garage cover cleanup', () => {
  it('only considers hashed cover uploads', () => {
    expect(isHashedGarageCover('custom-cover-0123456789.png')).toBe(true);
    expect(isHashedGarageCover('custom-cover.png')).toBe(false);
    expect(isHashedGarageCover('player-icon-0123456789.png')).toBe(false);
  });

  it('collects the covers every profile and instance uses', () => {
    const referenced = referencedGarageCovers([
      dashboard(
        {
          id: 'garagecover',
          enabled: true,
          layout,
          config: {
            imageFilename: 'C:\\data\\img\\custom-cover-aaaaaaaaaa.png',
          },
        },
        {
          id: 'garagecover-b',
          type: 'garagecover',
          enabled: false,
          layout,
          config: { imageFilename: 'custom-cover-bbbbbbbbbb.jpg' },
        },
        { id: 'radar', enabled: true, layout, config: { imageFilename: 'x' } }
      ),
      dashboard({
        id: 'garagecover',
        enabled: true,
        layout,
        config: { imageFilename: '/data/img/custom-cover-cccccccccc.webp' },
      }),
      null,
    ]);

    expect([...referenced].sort()).toEqual([
      'custom-cover-aaaaaaaaaa.png',
      'custom-cover-bbbbbbbbbb.jpg',
      'custom-cover-cccccccccc.webp',
    ]);
  });

  it('removes old covers nothing uses, never the new one or a recent one', () => {
    const now = 1_000_000;
    const old = now - 120_000;
    const files = [
      { name: 'custom-cover-aaaaaaaaaa.png', mtimeMs: old },
      { name: 'custom-cover-bbbbbbbbbb.png', mtimeMs: old },
      { name: 'custom-cover-cccccccccc.png', mtimeMs: old },
      { name: 'custom-cover-dddddddddd.png', mtimeMs: now - 5_000 },
      { name: 'custom-cover.png', mtimeMs: old },
      { name: 'player-icon.png', mtimeMs: old },
    ];

    expect(
      unusedGarageCovers(
        files,
        new Set(['custom-cover-aaaaaaaaaa.png']),
        'custom-cover-cccccccccc.png',
        now
      )
    ).toEqual(['custom-cover-bbbbbbbbbb.png']);
  });
});
