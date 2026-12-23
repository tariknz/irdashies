import { Meta, StoryObj } from '@storybook/react-vite';
import { TrackCanvas, TrackDriver, type TrackProps } from './TrackCanvas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { availableTrackIds } from '@irdashies/domain/track';
import { BROKEN_TRACKS } from '@irdashies/domain/track/tracks/brokenTracks';
import { useSessionStore, useTelemetryStore } from '@irdashies/context';
import type { LmuTrackMap, Session, Telemetry } from '@irdashies/types';
import { TrackLocation } from '@irdashies/types';
import lmuTrackMapStoryData from '@irdashies/domain/track/lmuTrackMapFixture.json';
import { useTrackId } from './hooks/useTrackId';
import {
  ChannelSnapshotDecorator,
  trackStateStorySnapshot,
} from '@irdashies/storybook';

// Inline data URL for a recognisable car-shaped icon. Embedding it inline keeps
// the story self-contained — no bridge or filesystem access required.
const SAMPLE_ICON_DATA_URL =
  'data:image/svg+xml;base64,' +
  btoa(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
      <defs>
        <linearGradient id="g" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color="#fde047"/>
          <stop offset="1" stop-color="#f97316"/>
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="30" fill="url(#g)" stroke="#1f2937" stroke-width="3"/>
      <path d="M16 38 L32 14 L48 38 Z" fill="#1f2937"/>
      <circle cx="32" cy="42" r="4" fill="#1f2937"/>
    </svg>
  `);

export default {
  component: TrackCanvas,
  title: 'widgets/TrackMap/components/TrackCanvas',
  decorators: [
    ChannelSnapshotDecorator({
      'track-state.snapshot': trackStateStorySnapshot,
    }),
  ],
  args: {
    turnLabels: {
      enabled: false,
      labelType: 'both',
      highContrast: true,
      labelFontSize: 100,
    },
    showCarNumbers: true,
    invertTrackColors: false,
    driverCircleSize: 40,
    playerCircleSize: 40,
    trackmapFontSize: 100,
    trackLineWidth: 20,
    trackOutlineWidth: 40,
    highlightColor: undefined,
    debug: true,
  },
  argTypes: {
    trackId: {
      control: { type: 'number' },
    },
    showCarNumbers: {
      control: { type: 'boolean' },
    },
    invertTrackColors: {
      control: { type: 'boolean' },
    },
    driverCircleSize: {
      control: { type: 'range', min: 10, max: 100, step: 1 },
    },
    playerCircleSize: {
      control: { type: 'range', min: 10, max: 100, step: 1 },
    },
    trackmapFontSize: {
      control: { type: 'range', min: 50, max: 150, step: 1 },
    },
    trackLineWidth: {
      control: { type: 'range', min: 5, max: 100, step: 1 },
    },
    trackOutlineWidth: {
      control: { type: 'range', min: 5, max: 150, step: 1 },
    },
    highlightColor: {
      control: { type: 'number' },
      description:
        'Highlight color for player circle (RGB number). Leave undefined to use amber (16096779).',
    },
    debug: {
      control: { type: 'boolean' },
    },
  },
} as Meta;

type Story = StoryObj<typeof TrackCanvas>;

const sampleData = [
  {
    driver: {
      CarIdx: 2,
      CarNumber: '20',
      CarClassID: 1,
      CarClassColor: 16767577,
      CarClassEstLapTime: 113.6302,
    },
    progress: 0.841148853302002,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 9,
      CarNumber: '38',
      CarClassID: 1,
      CarClassColor: 16767577,
      CarClassEstLapTime: 113.6302,
    },
    progress: 0.936923086643219,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 10,
      CarNumber: '39',
      CarClassID: 1,
      CarClassColor: 16767577,
      CarClassEstLapTime: 113.6302,
    },
    progress: 0.06046311929821968,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 13,
      CarNumber: '5',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.7775947451591492,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 15,
      CarNumber: '10',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.9761711955070496,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 16,
      CarNumber: '13',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.9293166399002075,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 18,
      CarNumber: '17',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.02848833240568638,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 19,
      CarNumber: '18',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.05448886379599571,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 20,
      CarNumber: '19',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.5834031105041504,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 22,
      CarNumber: '22',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.48615148663520813,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 23,
      CarNumber: '23',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.8612086772918701,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 24,
      CarNumber: '24',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.9262315034866333,
    isPlayer: true,
  },
  {
    driver: {
      CarIdx: 25,
      CarNumber: '25',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.8546850681304932,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 26,
      CarNumber: '31',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.7217929363250732,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 27,
      CarNumber: '32',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.8576954007148743,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 28,
      CarNumber: '1',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.37332478165626526,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 29,
      CarNumber: '2',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.6421698927879333,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 30,
      CarNumber: '3',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.9219207167625427,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 31,
      CarNumber: '6',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.6734675765037537,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 32,
      CarNumber: '7',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.525010883808136,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 33,
      CarNumber: '9',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.6666178107261658,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 35,
      CarNumber: '12',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.675060510635376,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 36,
      CarNumber: '16',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.8526926636695862,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 37,
      CarNumber: '27',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.7811623811721802,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 39,
      CarNumber: '29',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.7012394070625305,
    isPlayer: false,
  },
  {
    driver: {
      CarIdx: 40,
      CarNumber: '30',
      CarClassID: 3,
      CarClassColor: 11430911,
      CarClassEstLapTime: 126.2284,
    },
    progress: 0.8447133302688599,
    isPlayer: false,
  },
] as TrackDriver[];

export const Primary: Story = {
  args: {
    trackId: 1,
    drivers: sampleData,
    turnLabels: {
      enabled: true,
      labelType: 'both',
      highContrast: true,
      labelFontSize: 100,
    },
    showCarNumbers: true,
    invertTrackColors: false,
    driverCircleSize: 40,
    playerCircleSize: 40,
    trackmapFontSize: 100,
    trackLineWidth: 20,
    trackOutlineWidth: 40,
    highlightColor: undefined,
  },
};

export const InvertedTrackColors: Story = {
  args: {
    trackId: 1,
    drivers: sampleData,
    turnLabels: {
      enabled: true,
      labelType: 'both',
      highContrast: true,
      labelFontSize: 100,
    },
    showCarNumbers: true,
    invertTrackColors: true,
    driverCircleSize: 40,
    playerCircleSize: 40,
    trackmapFontSize: 100,
    trackLineWidth: 20,
    trackOutlineWidth: 40,
    highlightColor: undefined,
  },
};

export const MinimalStyling: Story = {
  args: {
    trackId: 1,
    drivers: sampleData,
    turnLabels: {
      enabled: false,
      labelType: 'both',
      highContrast: true,
      labelFontSize: 100,
    },
    showCarNumbers: true,
    invertTrackColors: false,
    driverCircleSize: 40,
    playerCircleSize: 40,
    trackmapFontSize: 100,
    trackLineWidth: 20,
    trackOutlineWidth: 40,
    highlightColor: undefined,
    isMinimalTrack: true,
    isMinimalCar: true,
  },
};

export const SingleClass: Story = {
  args: {
    trackId: 1,
    drivers: sampleData.filter(({ driver }) => driver.CarClassID === 2),
    turnLabels: {
      enabled: true,
      labelType: 'both',
      highContrast: true,
      labelFontSize: 100,
    },
    showCarNumbers: true,
    invertTrackColors: false,
    driverCircleSize: 40,
    playerCircleSize: 40,
    trackmapFontSize: 100,
    trackLineWidth: 20,
    trackOutlineWidth: 40,
    highlightColor: undefined,
  },
};

export const TurnNamesOnly: Story = {
  args: {
    trackId: 1,
    drivers: sampleData.filter(({ driver }) => driver.CarClassID === 2),
    turnLabels: {
      enabled: true,
      labelType: 'names',
      highContrast: true,
      labelFontSize: 100,
    },
  },
};

export const TurnNumbersOnly: Story = {
  args: {
    trackId: 1,
    drivers: sampleData.filter(({ driver }) => driver.CarClassID === 2),
    turnLabels: {
      enabled: true,
      labelType: 'numbers',
      highContrast: true,
      labelFontSize: 100,
    },
  },
};

export const SingleDriver: Story = {
  argTypes: {
    progress: {
      control: { type: 'range', min: 0, max: 1, step: 0.01 },
      description: 'Driver progress around the track (0-1)',
    },
    carNumber: {
      control: { type: 'text' },
      description: 'Driver car number',
    },
    isPlayer: {
      control: { type: 'boolean' },
    },
    carClassColor: {
      control: { type: 'number' },
      description: 'Driver car class color',
    },
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  render: (args: any) => {
    const drivers = [
      {
        driver: {
          CarIdx: 39,
          CarNumber: args.carNumber || '29',
          CarClassID: 3,
          CarClassColor: args.carClassColor || 11430911,
          CarClassEstLapTime: 126.2284,
        },
        progress: args.progress || 0,
        isPlayer: args.isPlayer || false,
      },
    ] as TrackDriver[];

    return (
      <TrackCanvas
        trackId={args.trackId}
        drivers={drivers}
        turnLabels={args.turnLabels}
        showCarNumbers={args.showCarNumbers ?? true}
        invertTrackColors={args.invertTrackColors ?? false}
        driverCircleSize={args.driverCircleSize ?? 40}
        playerCircleSize={args.playerCircleSize ?? 40}
        trackmapFontSize={args.trackmapFontSize ?? 100}
        trackLineWidth={args.trackLineWidth ?? 20}
        trackOutlineWidth={args.trackOutlineWidth ?? 40}
        highlightColor={args.highlightColor}
      />
    );
  },
  args: {
    trackId: 1,
    progress: 0,
    carNumber: '29',
    isPlayer: true,
    carClassColor: 11430911,
  },
} as Story;

export const CirclingAround: Story = {
  render: (args) => {
    const [drivers, setDrivers] = useState(args.drivers);
    useEffect(() => {
      const interval = setInterval(() => {
        const newDrivers = drivers.map((driver) => ({
          ...driver,
          progress: (driver.progress + 0.005) % 1,
        }));

        setDrivers(newDrivers);
      }, 50);

      return () => clearInterval(interval);
    });

    return (
      <TrackCanvas
        trackId={args.trackId}
        drivers={drivers}
        turnLabels={args.turnLabels}
        showCarNumbers={args.showCarNumbers ?? true}
        invertTrackColors={args.invertTrackColors ?? false}
        driverCircleSize={args.driverCircleSize ?? 40}
        playerCircleSize={args.playerCircleSize ?? 40}
        trackmapFontSize={args.trackmapFontSize ?? 100}
        trackLineWidth={args.trackLineWidth ?? 20}
        trackOutlineWidth={args.trackOutlineWidth ?? 40}
        highlightColor={args.highlightColor}
      />
    );
  },
  args: {
    trackId: 1,
    drivers: sampleData,
  },
};

const singleDriverData = [
  {
    driver: {
      CarIdx: 24,
      CarNumber: '24',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0,
    isPlayer: true,
  },
] as TrackDriver[];

export const CirclingAroundSingleDriver: Story = {
  render: (args) => {
    const [drivers, setDrivers] = useState(singleDriverData);
    useEffect(() => {
      const interval = setInterval(() => {
        setDrivers((prev) =>
          prev.map((d) => ({
            ...d,
            progress: (d.progress + 0.003) % 1,
          }))
        );
      }, 50);

      return () => clearInterval(interval);
    });

    return (
      <TrackCanvas
        trackId={args.trackId}
        drivers={drivers}
        turnLabels={args.turnLabels}
        showCarNumbers={args.showCarNumbers ?? true}
        invertTrackColors={args.invertTrackColors ?? false}
        driverCircleSize={args.driverCircleSize ?? 40}
        playerCircleSize={args.playerCircleSize ?? 40}
        trackmapFontSize={args.trackmapFontSize ?? 100}
        trackLineWidth={args.trackLineWidth ?? 20}
        trackOutlineWidth={args.trackOutlineWidth ?? 40}
        highlightColor={args.highlightColor}
      />
    );
  },
  args: {
    trackId: 1,
  },
};

const allTrackIds = availableTrackIds;

export const AllTracksGrid: Story = {
  render: (args) => {
    const trackSize = 150;

    return (
      <div className="p-4 bg-gray-900 min-h-screen font-sans">
        <h1 className="text-white text-center mb-6 text-2xl">
          All Available Tracks ({allTrackIds.length} total)
        </h1>
        <div
          className="grid gap-4 justify-center mx-auto"
          style={{
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            maxWidth: '100%',
            width: '100%',
          }}
        >
          {allTrackIds.map((trackId) => (
            <div
              key={trackId}
              className="border border-gray-600 rounded-lg overflow-hidden bg-gray-800 relative aspect-square"
              style={{ maxWidth: trackSize, maxHeight: trackSize }}
            >
              <div className="absolute top-1 left-1 bg-black bg-opacity-70 text-white px-2 py-1 rounded text-xs z-10">
                Track {trackId}
              </div>
              <div className="w-full h-full">
                <TrackCanvas
                  trackId={trackId}
                  drivers={sampleData}
                  turnLabels={args.turnLabels}
                  showCarNumbers={args.showCarNumbers ?? true}
                  invertTrackColors={args.invertTrackColors ?? false}
                  driverCircleSize={args.driverCircleSize ?? 40}
                  playerCircleSize={args.playerCircleSize ?? 40}
                  trackmapFontSize={args.trackmapFontSize ?? 100}
                  trackLineWidth={args.trackLineWidth ?? 20}
                  trackOutlineWidth={args.trackOutlineWidth ?? 40}
                  highlightColor={args.highlightColor}
                  debug={args.debug}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  },
};

// Mock sector data matching the mock session (6 sectors for track 1)
const mockSectors = [
  { SectorNum: 0, SectorStartPct: 0 },
  { SectorNum: 1, SectorStartPct: 0.184456 },
  { SectorNum: 2, SectorStartPct: 0.337214 },
  { SectorNum: 3, SectorStartPct: 0.504637 },
  { SectorNum: 4, SectorStartPct: 0.734279 },
  { SectorNum: 5, SectorStartPct: 0.829332 },
];

const statusPreviewDrivers = [
  sampleData[0],
  sampleData[2],
  sampleData[3],
  sampleData[4],
].map((entry, index) => ({
  ...entry,
  progress: 0.12 + index * 0.23,
  isPlayer: index === 3,
}));

export const DriverStatus: StoryObj<
  TrackProps & { showDriverStatus: boolean }
> = {
  decorators: [
    ChannelSnapshotDecorator({
      'track-state.snapshot': {
        ...trackStateStorySnapshot,
        carIdxTrackSurface: Array.from({ length: 16 }, (_, index) =>
          index === 15 ? TrackLocation.OffTrack : TrackLocation.OnTrack
        ),
      },
    }),
  ],
  args: {
    trackId: 1,
    drivers: statusPreviewDrivers,
    debug: false,
    isMinimalCar: false,
    showDriverStatus: true,
    driverStatus: { 2: 'repair', 10: 'penalty', 13: 'slowdown' },
  },
  render: ({ showDriverStatus, driverStatus, ...args }) => (
    <div className="aspect-[407/227] w-full max-w-[760px] bg-slate-900">
      <TrackCanvas
        {...args}
        driverStatus={showDriverStatus ? driverStatus : undefined}
      />
    </div>
  ),
};

export const SectorColorsAllTypes: Story = {
  args: {
    trackId: 1,
    drivers: sampleData,
    sectors: mockSectors,
    sectorColors: ['purple', 'green', 'yellow', 'red', 'default', 'green'],
    turnLabels: {
      enabled: false,
      labelType: 'both',
      highContrast: true,
      labelFontSize: 100,
    },
    showCarNumbers: false,
    invertTrackColors: false,
    driverCircleSize: 40,
    playerCircleSize: 40,
    trackmapFontSize: 100,
    trackLineWidth: 20,
    trackOutlineWidth: 40,
  },
};

export const SectorColorsAllPurple: Story = {
  args: {
    trackId: 1,
    drivers: sampleData,
    sectors: mockSectors,
    sectorColors: ['purple', 'purple', 'purple', 'purple', 'purple', 'purple'],
    showCarNumbers: false,
    turnLabels: {
      enabled: false,
      labelType: 'both',
      highContrast: true,
      labelFontSize: 100,
    },
    trackLineWidth: 20,
    trackOutlineWidth: 40,
  },
};

export const BrokenTracksGrid: Story = {
  render: (args) => {
    const trackSize = 200;

    return (
      <div className="p-4 bg-gray-900 min-h-screen font-sans">
        <h1 className="text-white text-center mb-6 text-2xl">
          Broken Tracks ({BROKEN_TRACKS.length} total)
        </h1>
        <p className="text-gray-400 text-center mb-6">
          These tracks are broken and will be hidden in production but available
          for debugging in development/storybook.
        </p>
        <div
          className="grid gap-4 justify-center mx-auto"
          style={{
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            maxWidth: '100%',
            width: '100%',
          }}
        >
          {BROKEN_TRACKS.map((brokenTrack) => (
            <div
              key={brokenTrack.id}
              className="border border-red-600 rounded-lg overflow-hidden bg-gray-800 relative aspect-square"
              style={{ maxWidth: trackSize, maxHeight: trackSize }}
            >
              <div className="w-full h-full">
                <TrackCanvas
                  trackId={brokenTrack.id}
                  drivers={sampleData}
                  turnLabels={args.turnLabels}
                  showCarNumbers={args.showCarNumbers ?? true}
                  invertTrackColors={args.invertTrackColors ?? false}
                  driverCircleSize={args.driverCircleSize ?? 40}
                  playerCircleSize={args.playerCircleSize ?? 40}
                  trackmapFontSize={args.trackmapFontSize ?? 100}
                  trackLineWidth={args.trackLineWidth ?? 20}
                  trackOutlineWidth={args.trackOutlineWidth ?? 40}
                  highlightColor={args.highlightColor}
                  debug={args.debug}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  },
};

// ---------------------------------------------------------------------------
// Player icon stories
// ---------------------------------------------------------------------------

const playerOnlyDrivers = [
  {
    driver: {
      CarIdx: 24,
      CarNumber: '24',
      CarClassID: 2,
      CarClassColor: 16734344,
      CarClassEstLapTime: 126.9374,
    },
    progress: 0.42,
    isPlayer: true,
  },
] as TrackDriver[];

export const WithPlayerIcon: Story = {
  render: (args) => {
    const [drivers, setDrivers] = useState(playerOnlyDrivers);
    useEffect(() => {
      const interval = setInterval(() => {
        setDrivers((prev) =>
          prev.map((d) => ({ ...d, progress: (d.progress + 0.003) % 1 }))
        );
      }, 50);
      return () => clearInterval(interval);
    }, []);

    return (
      <TrackCanvas
        trackId={args.trackId}
        drivers={drivers}
        turnLabels={args.turnLabels}
        showCarNumbers={args.showCarNumbers ?? true}
        invertTrackColors={args.invertTrackColors ?? false}
        driverCircleSize={args.driverCircleSize ?? 40}
        playerCircleSize={args.playerCircleSize ?? 60}
        trackmapFontSize={args.trackmapFontSize ?? 100}
        trackLineWidth={args.trackLineWidth ?? 20}
        trackOutlineWidth={args.trackOutlineWidth ?? 40}
        highlightColor={args.highlightColor}
        playerIconDataUrl={SAMPLE_ICON_DATA_URL}
      />
    );
  },
  args: {
    trackId: 1,
    playerCircleSize: 60,
  },
};

// This canvas only reads the session's track identity; the channel decorator
// supplies positional data. Update the same store used by SessionProvider.
const mapStorySession = (trackId: number, sessionId: number) =>
  ({
    WeekendInfo: { TrackID: trackId, SubSessionID: sessionId },
  }) as Session;

export const SessionChanges: Story = {
  args: { trackId: 1, drivers: sampleData },
  render: (args) => {
    const trackId = useTrackId();
    const sessionId = useSessionStore(
      (state) => state.session?.WeekendInfo?.SubSessionID
    );
    const lastTrack = useRef(1);
    const nextSessionId = useRef(1);

    useEffect(() => {
      const previous = useSessionStore.getState().session;
      useSessionStore.getState().setSession(mapStorySession(1, 1));
      return () => useSessionStore.setState({ session: previous });
    }, []);

    const changeSession = (id: number) => {
      lastTrack.current = id;
      nextSessionId.current += 1;
      useSessionStore
        .getState()
        .setSession(mapStorySession(id, nextSessionId.current));
    };

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {[1, 337, 5].map((id) => (
            <button
              key={id}
              className="rounded-sm bg-slate-700 px-3 py-2 text-white"
              onClick={() => changeSession(id)}
            >
              Track {id}
            </button>
          ))}
          <button
            className="rounded-sm bg-slate-700 px-3 py-2 text-white"
            onClick={() => changeSession(lastTrack.current)}
          >
            New session on same track
          </button>
          <button
            className="rounded-sm bg-slate-700 px-3 py-2 text-white"
            onClick={() => useSessionStore.getState().resetSession()}
          >
            Disconnect
          </button>
          <button
            className="rounded-sm bg-slate-700 px-3 py-2 text-white"
            onClick={() => changeSession(lastTrack.current)}
          >
            Reconnect
          </button>
          <button
            className="rounded-sm bg-slate-700 px-3 py-2 text-white"
            onClick={() => changeSession(999999)}
          >
            Unsupported track
          </button>
        </div>
        <p role="status" className="text-white">
          {trackId === undefined
            ? 'Disconnected'
            : `Track ${trackId}, session ${sessionId}`}
        </p>
        <div className="h-[500px]" data-testid="session-map">
          {trackId === undefined ? null : (
            <TrackCanvas {...args} trackId={trackId} />
          )}
        </div>
      </div>
    );
  },
};

export const WithPlayerIconMultiClass: Story = {
  render: (args) => {
    const [drivers, setDrivers] = useState(sampleData);
    useEffect(() => {
      const interval = setInterval(() => {
        setDrivers((prev) =>
          prev.map((d) => ({ ...d, progress: (d.progress + 0.003) % 1 }))
        );
      }, 50);
      return () => clearInterval(interval);
    }, []);

    return (
      <TrackCanvas
        trackId={args.trackId}
        drivers={drivers}
        turnLabels={args.turnLabels}
        showCarNumbers={args.showCarNumbers ?? true}
        invertTrackColors={args.invertTrackColors ?? false}
        driverCircleSize={args.driverCircleSize ?? 40}
        playerCircleSize={args.playerCircleSize ?? 50}
        trackmapFontSize={args.trackmapFontSize ?? 100}
        trackLineWidth={args.trackLineWidth ?? 20}
        trackOutlineWidth={args.trackOutlineWidth ?? 40}
        highlightColor={args.highlightColor}
        playerIconDataUrl={SAMPLE_ICON_DATA_URL}
      />
    );
  },
  args: {
    trackId: 1,
    playerCircleSize: 50,
  },
};

/**
 * Demonstrates the pit-road behaviour with a player icon: the icon stays drawn
 * at the player's track position but a darkened "P" badge is overlaid so the
 * pit-road state remains obvious.
 */
export const WithPlayerIconOnPitRoad: Story = {
  render: (args) => {
    // Inject a fake telemetry payload directly into the global store so
    // useTelemetryValues('CarIdxOnPitRoad') reports the player as in the pits.
    // CarIdx 24 is the player in playerOnlyDrivers.
    useEffect(() => {
      const onPitRoad = new Array(64).fill(false);
      onPitRoad[24] = true;
      const fakeTelemetry: Partial<Telemetry> = {
        CarIdxOnPitRoad: { value: onPitRoad },
      };
      const setTelemetry = useTelemetryStore.getState().setTelemetry;
      setTelemetry(fakeTelemetry as Telemetry);
      return () => useTelemetryStore.getState().resetTelemetry();
    }, []);

    const drivers = useMemo(() => playerOnlyDrivers, []);

    return (
      <TrackCanvas
        trackId={args.trackId}
        drivers={drivers}
        turnLabels={args.turnLabels}
        showCarNumbers={args.showCarNumbers ?? true}
        invertTrackColors={args.invertTrackColors ?? false}
        driverCircleSize={args.driverCircleSize ?? 40}
        playerCircleSize={args.playerCircleSize ?? 60}
        trackmapFontSize={args.trackmapFontSize ?? 100}
        trackLineWidth={args.trackLineWidth ?? 20}
        trackOutlineWidth={args.trackOutlineWidth ?? 40}
        highlightColor={args.highlightColor}
        playerIconDataUrl={SAMPLE_ICON_DATA_URL}
      />
    );
  },
  args: {
    trackId: 1,
    playerCircleSize: 60,
  },
};

const lmuStoryTrackMap = (values: readonly number[]): LmuTrackMap => {
  const points = Array.from({ length: values.length / 2 }, (_, index) => ({
    x: values[index * 2],
    y: values[index * 2 + 1],
  }));
  const path = `${points
    .map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'}${x},${y}`)
    .join(' ')} Z`;
  return {
    orientation: 'lmu-north-v2',
    active: {
      inside: path,
      outside: path,
      trackPathPoints: points,
      totalLength: points.length - 1,
    },
    startFinish: {
      line: `M${points[0].x},${points[0].y - 30} L${points[0].x},${points[0].y + 30}`,
      point: { ...points[0], length: 0 },
      direction: 'anticlockwise',
    },
  };
};

const LMU_STORY_TRACKS = Object.keys(lmuTrackMapStoryData);
const LMU_LABEL_SIZES = [50, 100, 200, 300];

export const LmuCornerLabels: StoryObj<TrackProps & { lmuTrack: string }> = {
  args: {
    trackId: 1,
    drivers: sampleData.slice(0, 3),
    lmuTrack: LMU_STORY_TRACKS[0],
    debug: false,
  },
  argTypes: {
    lmuTrack: { control: { type: 'select' }, options: LMU_STORY_TRACKS },
  },
  render: ({ lmuTrack, ...args }) => {
    const [ready, setReady] = useState(false);
    useEffect(() => {
      const previous = useSessionStore.getState().session;
      const values =
        lmuTrackMapStoryData[lmuTrack as keyof typeof lmuTrackMapStoryData];
      useSessionStore.getState().setSession({
        WeekendInfo: { TrackID: 1, SubSessionID: 1, TrackName: lmuTrack },
        LmuTrackMap: lmuStoryTrackMap(values),
      } as Session);
      setReady(true);
      return () => useSessionStore.setState({ session: previous });
    }, [lmuTrack]);
    if (!ready) return <></>;
    return (
      <div className="grid grid-cols-2 gap-2">
        {LMU_LABEL_SIZES.map((labelFontSize) => (
          <div key={labelFontSize} className="bg-slate-800">
            <p className="px-2 text-sm text-white">
              Relative Label Size {labelFontSize}%
            </p>
            <div className="h-[420px]">
              <TrackCanvas
                {...args}
                turnLabels={{
                  enabled: true,
                  labelType: 'both',
                  highContrast: true,
                  labelFontSize,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    );
  },
};

const pitExitArgs = {
  trackId: 1,
  drivers: sampleData,
  showCarNumbers: true,
  invertTrackColors: false,
  driverCircleSize: 40,
  playerCircleSize: 40,
  trackmapFontSize: 100,
  trackLineWidth: 20,
  trackOutlineWidth: 40,
  highlightColor: undefined,
};

export const PitExitEstimate: Story = {
  args: {
    ...pitExitArgs,
    pitExit: {
      anchorCarIdx: 24,
      offsetPct: 0.42,
      nearPct: 0.4,
      farPct: 0.44,
      state: 'ok',
      ahead: { carIdx: 32, gapSeconds: 2.2 },
      behind: { carIdx: 22, gapSeconds: 2.3 },
      trafficUncertain: false,
    },
  },
};

export const PitExitEstimateCalibrating: Story = {
  args: {
    ...pitExitArgs,
    pitExit: {
      anchorCarIdx: 24,
      offsetPct: 0.42,
      nearPct: 0.36,
      farPct: 0.48,
      state: 'calibrating',
      ahead: null,
      behind: null,
      trafficUncertain: false,
    },
  },
};

export const PitExitEstimateUnreliable: Story = {
  args: {
    ...pitExitArgs,
    pitExit: {
      anchorCarIdx: 24,
      offsetPct: 0.42,
      nearPct: 0.39,
      farPct: 0.45,
      state: 'unreliable',
      ahead: null,
      behind: null,
      trafficUncertain: false,
    },
  },
};

export const PitExitEstimateUncertainTraffic: Story = {
  args: {
    ...pitExitArgs,
    pitExit: {
      anchorCarIdx: 24,
      offsetPct: 0.42,
      nearPct: 0.37,
      farPct: 0.47,
      state: 'ok',
      ahead: { carIdx: 32, gapSeconds: 2.2 },
      behind: { carIdx: 22, gapSeconds: 0.3 },
      trafficUncertain: true,
    },
  },
};
