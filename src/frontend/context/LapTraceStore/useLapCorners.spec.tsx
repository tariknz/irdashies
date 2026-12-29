import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  LmuTrackMap,
  LovelyTrackSection,
  Session,
} from '@irdashies/types';
import { closeLmuTrackLoop } from '@irdashies/domain/track/useSessionTrackDrawing';
import { stadiumMap } from '@irdashies/domain/track/stadiumMapFixture';
import type { TrackDrawing } from '@irdashies/domain/track/trackDrawing';
import { loadTrackDrawing } from '@irdashies/domain/track/trackDrawingLoader';
import { useSessionStore } from '../SessionStore/SessionStore';
import { useLapTraceStore } from './LapTraceStore';
import { useLapCorners } from './useLapCorners';

vi.mock('@irdashies/domain/track/trackDrawingLoader', () => ({
  availableTrackIds: [],
  loadTrackDrawing: vi.fn(),
}));

const TRACK_M = 4000;
const SUZUKA = 175;
const NO_SECTIONS: LovelyTrackSection[] = [];
const DATA = [
  {
    section_id: 'a',
    name: 'Turn A',
    type: 'corner',
    start_pct: 0.1,
    end_pct: 0.2,
  },
] as LovelyTrackSection[];

const setSession = (trackId = 1, lmuMap?: LmuTrackMap) =>
  act(async () => {
    useSessionStore.setState({
      session: {
        WeekendInfo: { TrackName: 'no such track', TrackID: trackId },
        LmuTrackMap: lmuMap,
      } as Session,
    });
  });

const mount = (sections = NO_SECTIONS) =>
  renderHook(() => useLapCorners(sections)).result;

describe('useLapCorners', () => {
  let drawing: TrackDrawing;

  beforeEach(async () => {
    drawing = closeLmuTrackLoop(stadiumMap(TRACK_M));
    vi.mocked(loadTrackDrawing).mockReset();
    vi.mocked(loadTrackDrawing).mockImplementation(async () => drawing);
    useLapTraceStore.setState({
      trackLengthM: TRACK_M,
      detectedCorners: [{ brakeM: 100, slowestM: 200, laps: 3 }],
    });
    await setSession();
  });

  afterEach(() => {
    cleanup();
    useLapTraceStore.getState().reset();
    useSessionStore.getState().resetSession();
  });

  it('uses the track data where it has corners, and loads no map', async () => {
    const result = mount(DATA);
    await act(async () => undefined);
    expect(result.current.source).toBe('data');
    expect(result.current.corners).toHaveLength(1);
    expect(loadTrackDrawing).not.toHaveBeenCalled();
  });

  it('uses the map before what the braking showed', async () => {
    const result = mount();
    await act(async () => undefined);
    expect(result.current.source).toBe('map');
    expect(result.current.corners.map(({ name }) => name)).toEqual([
      'T1',
      'T2',
    ]);
  });

  it('knows nothing while the map is loading', async () => {
    let finish: (value: TrackDrawing | null) => void = () => undefined;
    vi.mocked(loadTrackDrawing).mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    );
    const result = mount();
    expect(result.current).toEqual({ corners: [], source: 'unknown' });
    await act(async () => finish(null));
    expect(result.current.source).toBe('braking');
    expect(result.current.corners).toHaveLength(1);
  });

  it('knows nothing until a session names its track', () => {
    act(() => useSessionStore.getState().resetSession());
    expect(mount().current).toEqual({ corners: [], source: 'unknown' });
  });

  it('uses the braking where the drawing is broken or has no bend', async () => {
    await setSession(SUZUKA);
    const broken = mount();
    await act(async () => undefined);
    expect(broken.current.source).toBe('braking');

    const { active, ...rest } = drawing;
    drawing = {
      ...rest,
      active: {
        ...active,
        // A circle this long is too wide to be a bend.
        trackPathPoints: Array.from({ length: 361 }, (_, degree) => ({
          x: Math.cos((degree * Math.PI) / 180),
          y: Math.sin((degree * Math.PI) / 180),
        })),
        totalLength: 2 * Math.PI,
      },
    };
    await setSession(2);
    const circle = mount();
    await act(async () => undefined);
    expect(circle.current.source).toBe('braking');
  });

  it('changes to the LMU map when it arrives, and keeps one list from then on', async () => {
    drawing = null as unknown as TrackDrawing;
    const result = mount();
    const other = mount();
    await act(async () => undefined);
    expect(result.current.source).toBe('braking');

    const map = stadiumMap(TRACK_M);
    await setSession(1, map);
    expect(result.current.source).toBe('map');
    const { corners } = result.current;
    expect(other.current.corners).toBe(corners);
    // Every session message brings its own copy of the map.
    await setSession(1, structuredClone(map));
    expect(result.current.corners).toBe(corners);
  });
});
