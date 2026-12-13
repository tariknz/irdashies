import type { DashboardLayout } from '@irdashies/types';

const HASHED_COVER = /^custom-cover-[0-9a-f]{10}\.(png|jpg|gif|webp)$/;
const MIN_AGE_MS = 60_000;

export const isHashedGarageCover = (name: string): boolean =>
  HASHED_COVER.test(name);

export const referencedGarageCovers = (
  dashboards: readonly (DashboardLayout | null | undefined)[]
): Set<string> => {
  const referenced = new Set<string>();
  for (const dashboard of dashboards) {
    for (const widget of dashboard?.widgets ?? []) {
      if ((widget.type ?? widget.id) !== 'garagecover') continue;
      const file = (widget.config as { imageFilename?: unknown } | undefined)
        ?.imageFilename;
      if (typeof file !== 'string' || !file) continue;
      referenced.add(file.split(/[\\/]/).pop() ?? file);
    }
  }
  return referenced;
};

export const unusedGarageCovers = (
  files: readonly { name: string; mtimeMs: number }[],
  referenced: ReadonlySet<string>,
  keep: string,
  now: number
): string[] =>
  files
    .filter(
      ({ name, mtimeMs }) =>
        isHashedGarageCover(name) &&
        name !== keep &&
        !referenced.has(name) &&
        now - mtimeMs >= MIN_AGE_MS
    )
    .map(({ name }) => name);
