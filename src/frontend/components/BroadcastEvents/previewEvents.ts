import type { BroadcastEvent, EventKind } from './eventDetection';

const DEMO_KINDS: readonly EventKind[] = [
  'crash',
  'yellow',
  'fastestLap',
  'slowdown',
  'pitStop',
  'blackFlag',
  'meatball',
  'caution',
  'disqualified',
  'offTrack',
  'finalLap',
  'checkered',
];

const DEMO_DETAIL: Partial<Record<EventKind, Partial<BroadcastEvent>>> = {
  fastestLap: { lapTime: '1:47.382' },
  pitStop: { pitLaneSeconds: 38.4 },
};

/** Flags that belong to the whole field rather than one car. */
const FIELD_KINDS: ReadonlySet<EventKind> = new Set(['caution', 'finalLap']);

/**
 * The n-th made-up event for the settings preview, cycling through the enabled kinds and
 * the cars in the session. A full course yellow has no car of its own.
 */
export const previewEvent = (
  n: number,
  carIdxs: readonly number[],
  enabled?: Partial<Record<EventKind, boolean>>
): BroadcastEvent | undefined => {
  const kinds = DEMO_KINDS.filter((k) => enabled?.[k] !== false);
  if (!kinds.length) return undefined;
  const kind = kinds[n % kinds.length];
  const carIdx =
    FIELD_KINDS.has(kind) || !carIdxs.length
      ? undefined
      : carIdxs[n % carIdxs.length];
  return {
    id: `demo-${n}`,
    kind,
    carIdx,
    lap: n + 1,
    ...DEMO_DETAIL[kind],
  };
};
