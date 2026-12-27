import type { GridCommand, GridPlayback } from '@irdashies/types';
export const autoPlayback = (
  gridding: boolean,
  started: number
): GridPlayback => ({
  mode: 'auto',
  gridding,
  started,
  offset: 0,
  paused: false,
});
export function applyGridCommand(
  current: GridPlayback,
  value: GridCommand,
  started: number
): GridPlayback {
  const manual = { ...current, mode: 'manual' as const, started };
  switch (value.action) {
    case 'auto':
      return autoPlayback(current.gridding, started);

    case 'hide':
      return { ...autoPlayback(current.gridding, started), mode: 'hidden' };

    case 'restart':
    case 'show':
      return { ...manual, paused: false, offset: 0 };

    case 'pause':
      if (current.paused) return current;

      return {
        ...manual,
        paused: true,
        offset: current.offset + Math.max(0, started - current.started),
      };

    case 'resume':
      if (!current.paused) return current;
      return { ...manual, paused: false };

    case 'class':
      return {
        ...manual,
        classKey: value.classKey || undefined,
        offset: 0,
        paused: false,
      };

    case 'seek':
      return { ...manual, offset: value.offset };
  }
}
