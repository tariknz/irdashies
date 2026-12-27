import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined),
}));

import { writeFile } from 'node:fs/promises';
import { downloadAssetCatalogs } from './download-asset-catalogs';

describe('downloadAssetCatalogs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reports only the catalogs this run downloaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('carclass/get'))
          return new Response('unavailable', { status: 503 });
        if (url.startsWith('https://members-ng.iracing.com/'))
          return Response.json({ link: `https://cdn.example/${url}` });
        return new Response('[]');
      })
    );

    const downloaded = await downloadAssetCatalogs('token');

    expect(downloaded.has('car-classes')).toBe(false);
    expect(downloaded.has('series')).toBe(true);
    expect(writeFile).not.toHaveBeenCalledWith(
      'asset-data/car-classes.json',
      expect.anything(),
      'utf8'
    );
  });
});
