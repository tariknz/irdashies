import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type {
  ChannelBridge,
  ChannelName,
  ChannelPayloads,
  FuelCalculatorBridge,
  FuelProjectionSnapshot,
} from '@irdashies/types';
import { defaultFuelCalculatorSettings } from './defaults';
import { useFuelCalculation } from './useFuelCalculation';
import { useFuelBasisStore, useFuelStore } from '@irdashies/context';

const projection: FuelProjectionSnapshot = {
  isReplay: false,
  fuelLevel: 41.750274658203125,
  fuelLevelPct: 0.4,
  currentLap: 3,
  lapDistPct: 0.00005058342503616586,
  currentLapUsage: 0,
  projectedLapUsage: 3.77,
  lastLapUsage: 3.6420249938964844,
  sessionLapsRemain: 14,
  sessionTimeRemain: 1200,
  sessionTimeTotal: 1800,
  sessionFlags: 268697600,
  sessionState: 4,
  sessionNum: 0,
  sessionLaps: 16,
  calculatedTotalRaceLaps: 16,
  estimatedLapsRemaining: 0,
  hasValidRaceEstimate: false,
  isFixedLapRace: true,
  sessionType: 'Race',
  isOnTrack: true,
  fuelTankCapacity: 104,
  completedLaps: [
    {
      lapNumber: 2,
      fuelUsed: 3.6420249938964844,
      lapTime: 131.3166666665473,
      isGreenFlag: true,
      isValidForCalc: true,
      isOutLap: false,
      isInLap: false,
      wasTowed: false,
      timestamp: 340270,
      sessionNum: 0,
    },
    {
      lapNumber: 1,
      fuelUsed: 3.565399169921875,
      lapTime: 139.73333333336973,
      isGreenFlag: true,
      isValidForCalc: true,
      isOutLap: false,
      isInLap: false,
      wasTowed: false,
      timestamp: 208971,
      sessionNum: 0,
    },
  ],
  engine: {
    accumulatedRefuel: 0,
    isLapDistPctReset: false,
    lapCrossingTime: 431.2000005085652,
    lapStartFuel: 41.750274658203125,
    lastLap: 3,
    lastLapDistPct: 0.00005058342503616586,
    lastSessionFlags: 268697600,
    wasOnPitRoad: false,
    lapStartVirtualEnergy: 0,
    accumulatedEnergyRefill: 0,
  },
};

const bridge: ChannelBridge = {
  subscribe: <K extends ChannelName>(
    _channel: K,
    callback: (payload: ChannelPayloads[K]) => void
  ) => {
    callback(projection as ChannelPayloads[K]);
    return () => undefined;
  },
};

describe('useFuelCalculation channel parity', () => {
  beforeEach(() => {
    useFuelStore.getState().clearAllData();
    window.channelBridge = bridge;
  });

  it('uses the completed lap from the current snapshot at a lap crossing', async () => {
    const { result } = renderHook(() =>
      useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
        ...defaultFuelCalculatorSettings,
        enableStorage: false,
        enableLogging: false,
      })
    );

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.lastLapUsage).toBeCloseTo(3.6420249938964844);
    expect(result.current?.avgLaps).toBeCloseTo(3.6037120819091797);
    expect(result.current?.currentLap).toBe(3);
  });

  it('computes virtual energy metrics and recommended fuel ratio for LMU', async () => {
    const lmuProjection: FuelProjectionSnapshot = {
      ...projection,
      virtualEnergyPct: 40,
      maxVirtualEnergy: 100,
      fuelRatio: 0.9,
      completedLaps: [
        { ...projection.completedLaps[0], virtualEnergyUsed: 4.2 },
        { ...projection.completedLaps[1], virtualEnergyUsed: 4.0 },
      ],
    };
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        callback(lmuProjection as ChannelPayloads[K]);
        return () => undefined;
      },
    };

    const { result } = renderHook(() =>
      useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
        ...defaultFuelCalculatorSettings,
        enableStorage: false,
        enableLogging: false,
      })
    );

    await waitFor(() => expect(result.current).not.toBeNull());
    const calc = result.current;
    expect(calc?.isEnergyLimited).toBe(true);
    expect(calc?.virtualEnergy).toBe(40);
    expect(calc?.avgVirtualEnergyPerLap).toBeCloseTo(4.1, 5);
    expect(calc?.lapsWithEnergy).toBeCloseTo(40 / 4.1, 5);
    expect(calc?.currentFuelRatio).toBe(0.9);
    // avg fuel per lap / avg VE per lap = litres per percent of VE
    expect(calc?.recommendedFuelRatio).toBeCloseTo(
      (calc?.avgLaps ?? 0) / 4.1,
      5
    );
    expect(calc?.energyToFinish).toBeGreaterThan(40);
    expect(calc?.energyToAdd).toBeCloseTo((calc?.energyToFinish ?? 0) - 40, 5);
  });

  it.each([32767, 30])(
    'uses the validated timed-race distance with raw remaining laps %s',
    async (rawLaps) => {
      window.channelBridge = {
        subscribe: <K extends ChannelName>(
          _channel: K,
          callback: (payload: ChannelPayloads[K]) => void
        ) => {
          callback({
            ...projection,
            currentLap: 8,
            lapDistPct: 0.8,
            sessionLaps: 'unlimited',
            sessionNum: 2,
            sessionLapsRemain: rawLaps,
            calculatedTotalRaceLaps: 20.1,
            estimatedLapsRemaining: 9.2,
            hasValidRaceEstimate: true,
            isFixedLapRace: false,
          } as ChannelPayloads[K]);
          return () => undefined;
        },
      };

      const { result } = renderHook(() =>
        useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
          ...defaultFuelCalculatorSettings,
          enableStorage: false,
          enableLogging: false,
        })
      );

      await waitFor(() => expect(result.current).not.toBeNull());
      expect(result.current?.lapsRemaining).toBe(9.2);
      expect(result.current?.lapsRemaining).not.toBeCloseTo(12.2);
      expect(result.current?.fuelToFinish).toBeCloseTo(
        9.2 * (result.current?.avgLaps ?? 0) +
          (defaultFuelCalculatorSettings.safetyMargin + 0.25) * 1.3
      );
    }
  );

  it.each([32767, 30])(
    'uses the active heat distance instead of raw remaining laps (%s)',
    async (rawLaps) => {
      window.channelBridge = {
        subscribe: <K extends ChannelName>(
          _channel: K,
          callback: (payload: ChannelPayloads[K]) => void
        ) => {
          callback({
            ...projection,
            sessionNum: 2,
            currentLap: 3,
            lapDistPct: 0.25,
            sessionLaps: 8,
            sessionLapsRemain: rawLaps,
            sessionTimeRemain: 604800,
            calculatedTotalRaceLaps: 8,
            estimatedLapsRemaining: 5.75,
            hasValidRaceEstimate: true,
            isFixedLapRace: true,
          } as ChannelPayloads[K]);
          return () => undefined;
        },
      };
      const { result } = renderHook(() =>
        useFuelCalculation(0.3, {
          ...defaultFuelCalculatorSettings,
          enableStorage: false,
          enableLogging: false,
        })
      );
      await waitFor(() => expect(result.current?.totalLaps).toBe(8));
      expect(result.current?.lapsRemaining).toBe(5.75);
      expect(result.current?.fuelToFinish).toBeCloseTo(
        5.75 * (result.current?.avgLaps ?? 0) + (0.3 + 0.25) * 1.3
      );
    }
  );

  it('accepts a validated zero-lap timed-race estimate', async () => {
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        callback({
          ...projection,
          currentLap: 8,
          lapDistPct: 0.8,
          sessionLaps: 'unlimited',
          sessionLapsRemain: 32767,
          calculatedTotalRaceLaps: 8,
          estimatedLapsRemaining: 0,
          hasValidRaceEstimate: true,
          isFixedLapRace: false,
        } as ChannelPayloads[K]);
        return () => undefined;
      },
    };

    const { result } = renderHook(() =>
      useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
        ...defaultFuelCalculatorSettings,
        enableStorage: false,
        enableLogging: false,
      })
    );

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.lapsRemaining).toBe(0);
  });

  it('does not load or save live history for recorded replay', async () => {
    const getHistoricalLaps = vi.fn(async () => []);
    const saveLap = vi.fn(async () => undefined);
    window.fuelCalculatorBridge = {
      getHistoricalLaps,
      saveLap,
      clearHistory: vi.fn(async () => undefined),
      clearAllHistory: vi.fn(async () => undefined),
      getQualifyMax: vi.fn(async () => null),
      saveQualifyMax: vi.fn(async () => undefined),
      startNewLog: vi.fn(async () => undefined),
      logData: vi.fn(async () => undefined),
    } satisfies FuelCalculatorBridge;
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        callback({
          ...projection,
          isReplay: true,
          trackId: 'roadamerica full',
          carName: 'bmwm4gt3',
        } as unknown as ChannelPayloads[K]);
        return () => undefined;
      },
    };

    const { result } = renderHook(() =>
      useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
        ...defaultFuelCalculatorSettings,
        enableStorage: true,
      })
    );

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(getHistoricalLaps).not.toHaveBeenCalled();
    expect(saveLap).not.toHaveBeenCalled();
  });

  it('persists completed laps under the projection context', async () => {
    const saveLap = vi.fn(async () => undefined);
    window.fuelCalculatorBridge = {
      getHistoricalLaps: vi.fn(async () => []),
      saveLap,
      clearHistory: vi.fn(async () => undefined),
      clearAllHistory: vi.fn(async () => undefined),
      getQualifyMax: vi.fn(async () => null),
      saveQualifyMax: vi.fn(async () => undefined),
      startNewLog: vi.fn(async () => undefined),
      logData: vi.fn(async () => undefined),
    } satisfies FuelCalculatorBridge;
    useFuelStore.setState({ trackId: 'old-track', carName: 'old-car' });
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        callback({
          ...projection,
          trackId: 'new-track',
          carName: 'new-car',
          completedLaps: projection.completedLaps.slice(0, 1),
        } as unknown as ChannelPayloads[K]);
        return () => undefined;
      },
    };

    renderHook(() =>
      useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
        ...defaultFuelCalculatorSettings,
        enableStorage: true,
      })
    );

    await waitFor(() => expect(saveLap).toHaveBeenCalledOnce());
    expect(saveLap).toHaveBeenCalledWith(
      'new-track',
      'new-car',
      projection.completedLaps[0]
    );
  });

  it('never writes to disk when embedded', async () => {
    const getHistoricalLaps = vi.fn(async () => []);
    const saveLap = vi.fn(async () => undefined);
    const saveQualifyMax = vi.fn(async () => undefined);
    const startNewLog = vi.fn(async () => undefined);
    const logData = vi.fn(async () => undefined);
    window.fuelCalculatorBridge = {
      getHistoricalLaps,
      saveLap,
      clearHistory: vi.fn(async () => undefined),
      clearAllHistory: vi.fn(async () => undefined),
      getQualifyMax: vi.fn(async () => null),
      saveQualifyMax,
      startNewLog,
      logData,
    } satisfies FuelCalculatorBridge;
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        callback({
          ...projection,
          sessionType: 'Open Qualify',
          trackId: 'new-track',
          carName: 'new-car',
        } as unknown as ChannelPayloads[K]);
        return () => undefined;
      },
    };

    const { result } = renderHook(() =>
      useFuelCalculation(
        defaultFuelCalculatorSettings.safetyMargin,
        {
          ...defaultFuelCalculatorSettings,
          enableStorage: true,
          enableLogging: true,
        },
        true
      )
    );

    // Reads still run. The same effects that would write have now fired.
    await waitFor(() => expect(getHistoricalLaps).toHaveBeenCalled());
    await waitFor(() =>
      expect(useFuelStore.getState().qualifyConsumption).not.toBeNull()
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).not.toBeNull();
    expect(saveLap).not.toHaveBeenCalled();
    expect(saveQualifyMax).not.toHaveBeenCalled();
    expect(startNewLog).not.toHaveBeenCalled();
    expect(logData).not.toHaveBeenCalled();
  });

  it('retries lap persistence after a failed save', async () => {
    const saveLap = vi
      .fn<FuelCalculatorBridge['saveLap']>()
      .mockRejectedValueOnce(new Error('write failed'))
      .mockResolvedValue(undefined);
    window.fuelCalculatorBridge = {
      getHistoricalLaps: vi.fn(async () => []),
      saveLap,
      clearHistory: vi.fn(async () => undefined),
      clearAllHistory: vi.fn(async () => undefined),
      getQualifyMax: vi.fn(async () => null),
      saveQualifyMax: vi.fn(async () => undefined),
      startNewLog: vi.fn(async () => undefined),
      logData: vi.fn(async () => undefined),
    } satisfies FuelCalculatorBridge;
    const subscribers = new Set<(snapshot: FuelProjectionSnapshot) => void>();
    const liveProjection = {
      ...projection,
      trackId: 'new-track',
      carName: 'new-car',
      completedLaps: projection.completedLaps.slice(0, 1),
    };
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        const typedCallback = callback as (
          snapshot: FuelProjectionSnapshot
        ) => void;
        subscribers.add(typedCallback);
        typedCallback(liveProjection);
        return () => subscribers.delete(typedCallback);
      },
    };

    renderHook(() =>
      useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
        ...defaultFuelCalculatorSettings,
        enableStorage: true,
      })
    );
    await waitFor(() => expect(saveLap).toHaveBeenCalledOnce());
    await act(async () => {
      await Promise.resolve();
      subscribers.forEach((subscriber) =>
        subscriber({
          ...liveProjection,
          completedLaps: [...liveProjection.completedLaps],
        })
      );
    });

    await waitFor(() => expect(saveLap).toHaveBeenCalledTimes(2));
  });
});

describe('useFuelCalculation tank capacity', () => {
  /** A snapshot with no completed laps, as every session has until lap one. */
  const withoutLaps = (
    overrides: Partial<FuelProjectionSnapshot> = {}
  ): FuelProjectionSnapshot => ({
    ...projection,
    completedLaps: [],
    currentLap: 1,
    ...overrides,
  });

  const renderWith = (snapshot: FuelProjectionSnapshot) => {
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        callback(snapshot as ChannelPayloads[K]);
        return () => undefined;
      },
    };
    return renderHook(() =>
      useFuelCalculation(defaultFuelCalculatorSettings.safetyMargin, {
        ...defaultFuelCalculatorSettings,
        enableStorage: false,
        enableLogging: false,
      })
    );
  };

  it("reports the session's capacity before any lap is complete", async () => {
    // The early return used to carry a hardcoded 60, so an LMP2 that had
    // already reported a 100 L tank was shown as 60 until its first lap.
    const { result } = renderWith(withoutLaps({ fuelTankCapacity: 100 }));

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.fuelTankCapacity).toBe(100);
  });

  it('falls back to the default when the session reports none', async () => {
    const { result } = renderWith(withoutLaps({ fuelTankCapacity: 0 }));

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.fuelTankCapacity).toBe(60);
  });

  it('keeps reporting it once laps exist', async () => {
    const { result } = renderWith({ ...projection, fuelTankCapacity: 100 });

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.fuelTankCapacity).toBe(100);
  });
});

describe('useFuelCalculation with several instances in a window', () => {
  const live = {
    ...projection,
    trackId: 'new-track',
    carName: 'new-car',
  } as FuelProjectionSnapshot;
  let subscribers: Set<(snapshot: FuelProjectionSnapshot) => void>;
  let disk: {
    getHistoricalLaps: ReturnType<typeof vi.fn>;
    getQualifyMax: ReturnType<typeof vi.fn>;
    saveLap: ReturnType<typeof vi.fn>;
    logData: ReturnType<typeof vi.fn>;
  };

  const instance = (
    safetyMargin: number,
    overrides: Partial<typeof defaultFuelCalculatorSettings> = {}
  ) => ({
    safetyMargin,
    settings: {
      ...defaultFuelCalculatorSettings,
      enableStorage: true,
      enableLogging: true,
      ...overrides,
    },
  });

  const publish = (snapshot: FuelProjectionSnapshot) =>
    act(async () => {
      subscribers.forEach((subscriber) => subscriber(snapshot));
    });

  beforeEach(() => {
    useFuelStore.getState().clearAllData();
    disk = {
      getHistoricalLaps: vi.fn(async () => []),
      getQualifyMax: vi.fn(async () => null),
      saveLap: vi.fn(async () => undefined),
      logData: vi.fn(async () => undefined),
    };
    window.fuelCalculatorBridge = {
      ...disk,
      clearHistory: vi.fn(async () => undefined),
      clearAllHistory: vi.fn(async () => undefined),
      saveQualifyMax: vi.fn(async () => undefined),
      startNewLog: vi.fn(async () => undefined),
    } as unknown as FuelCalculatorBridge;
    subscribers = new Set();
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        const typed = callback as (snapshot: FuelProjectionSnapshot) => void;
        subscribers.add(typed);
        typed(live);
        return () => subscribers.delete(typed);
      },
    };
  });

  it('loads, saves and logs once, and applies each instance its own settings', async () => {
    const lastLapOnly = instance(0.3, { avgLapsCount: 1 });
    const twoLaps = instance(2, { avgLapsCount: 2 });
    const { result } = renderHook(() => [
      useFuelCalculation(lastLapOnly.safetyMargin, lastLapOnly.settings),
      useFuelCalculation(twoLaps.safetyMargin, twoLaps.settings),
    ]);

    await waitFor(() => expect(disk.saveLap).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(disk.logData).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });

    expect(disk.getHistoricalLaps).toHaveBeenCalledOnce();
    expect(disk.getQualifyMax).toHaveBeenCalledOnce();
    expect(disk.saveLap).toHaveBeenCalledTimes(2);
    expect(disk.logData).toHaveBeenCalledOnce();

    const [first, second] = result.current;
    expect(first?.avgLaps).toBeCloseTo(3.6420249938964844);
    expect(second?.avgLaps).toBeCloseTo(3.6037120819091797);
    expect(first?.lastLapUsage).toBe(second?.lastLapUsage);
    expect(second?.fuelToFinish).toBeGreaterThan(first?.fuelToFinish ?? 0);
  });

  it('keeps every instance up to date after the one doing the work goes', async () => {
    const settings = instance(0.3);
    const first = renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );
    const second = renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );
    await waitFor(() =>
      expect(second.result.current?.fuelLevel).toBeCloseTo(live.fuelLevel)
    );

    first.unmount();
    await publish({ ...live, fuelLevel: 20 });

    await waitFor(() => expect(second.result.current?.fuelLevel).toBe(20));
  });

  it('saves laps when an overlay instance sits beside an embedded one', async () => {
    const settings = instance(0.3);
    renderHook(() => [
      useFuelCalculation(settings.safetyMargin, settings.settings, true),
      useFuelCalculation(settings.safetyMargin, settings.settings),
    ]);

    await waitFor(() => expect(disk.saveLap).toHaveBeenCalledTimes(2));
  });

  const storedLap = {
    ...projection.completedLaps[0],
    lapNumber: 50,
    timestamp: 1,
    fuelUsed: 4,
  };
  const hasStoredLap = () =>
    useFuelStore
      .getState()
      .getLapHistory()
      .some((lap) => lap.lapNumber === 50 && lap.isHistorical);

  it('keeps the shared history when the work passes to an instance without storage', async () => {
    disk.getHistoricalLaps.mockResolvedValue([storedLap]);
    const withStorage = instance(0.3);
    const withoutStorage = instance(0.3, { enableStorage: false });
    const first = renderHook(() =>
      useFuelCalculation(withStorage.safetyMargin, withStorage.settings)
    );
    const second = renderHook(() =>
      useFuelCalculation(withoutStorage.safetyMargin, withoutStorage.settings)
    );
    await waitFor(() => expect(hasStoredLap()).toBe(true));

    first.unmount();
    await publish({ ...live, fuelLevel: 20 });

    await waitFor(() => expect(second.result.current?.fuelLevel).toBe(20));
    expect(hasStoredLap()).toBe(true);
    expect(disk.getHistoricalLaps).toHaveBeenCalledOnce();
  });

  it('loads history when an instance with storage joins later', async () => {
    disk.getHistoricalLaps.mockResolvedValue([storedLap]);
    const withoutStorage = instance(0.3, { enableStorage: false });
    const withStorage = instance(0.3);
    const first = renderHook(() =>
      useFuelCalculation(withoutStorage.safetyMargin, withoutStorage.settings)
    );
    await waitFor(() => expect(first.result.current).not.toBeNull());
    expect(disk.getHistoricalLaps).not.toHaveBeenCalled();

    renderHook(() =>
      useFuelCalculation(withStorage.safetyMargin, withStorage.settings)
    );

    await waitFor(() => expect(hasStoredLap()).toBe(true));
    expect(disk.getHistoricalLaps).toHaveBeenCalledOnce();
    expect(
      useFuelStore
        .getState()
        .getLapHistory()
        .some((lap) => lap.lapNumber === 2 && !lap.isHistorical)
    ).toBe(true);
  });

  it('reads the stored laps again after a disconnect', async () => {
    disk.getHistoricalLaps.mockResolvedValue([storedLap]);
    const settings = instance(0.3);
    renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );
    await waitFor(() => expect(hasStoredLap()).toBe(true));

    act(() => {
      useFuelStore.getState().clearAllData();
      useFuelBasisStore.getState().reset();
    });

    await waitFor(() => expect(hasStoredLap()).toBe(true));
    expect(disk.getHistoricalLaps).toHaveBeenCalledTimes(2);
  });

  it('retries a failed history read without reading the qualifying maximum again', async () => {
    disk.getHistoricalLaps
      .mockRejectedValueOnce(new Error('ipc unavailable'))
      .mockResolvedValue([storedLap]);
    const settings = instance(0.3);
    renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );

    await waitFor(() => expect(hasStoredLap()).toBe(true), { timeout: 5000 });
    expect(disk.getHistoricalLaps).toHaveBeenCalledTimes(2);
    expect(disk.getQualifyMax).toHaveBeenCalledOnce();
  });

  it('does not start a new log when the work passes on while the car stays on track', async () => {
    const startNewLog = window.fuelCalculatorBridge.startNewLog as ReturnType<
      typeof vi.fn
    >;
    const settings = instance(0.3);
    const first = renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );
    const second = renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );
    await waitFor(() => expect(second.result.current).not.toBeNull());
    const rotations = startNewLog.mock.calls.length;

    first.unmount();
    await publish({ ...live, fuelLevel: 20 });

    await waitFor(() => expect(second.result.current?.fuelLevel).toBe(20));
    expect(startNewLog).toHaveBeenCalledTimes(rotations);
  });

  it('retries a history read that fails after the calculator that started it goes', async () => {
    let failFirstRead: (error: Error) => void = () => undefined;
    disk.getHistoricalLaps
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failFirstRead = reject;
          })
      )
      .mockResolvedValue([storedLap]);
    const settings = instance(0.3);
    const first = renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );
    await waitFor(() => expect(disk.getHistoricalLaps).toHaveBeenCalledOnce());
    renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );

    first.unmount();
    await act(async () => {
      failFirstRead(new Error('ipc unavailable'));
    });

    await waitFor(() => expect(hasStoredLap()).toBe(true), { timeout: 5000 });
    expect(disk.getHistoricalLaps).toHaveBeenCalledTimes(2);
  });

  it('saves the qualifying maximum when a writer joins after it was measured', async () => {
    const qualifying = {
      ...live,
      sessionType: 'Lone Qualify',
    } as FuelProjectionSnapshot;
    window.channelBridge = {
      subscribe: <K extends ChannelName>(
        _channel: K,
        callback: (payload: ChannelPayloads[K]) => void
      ) => {
        const typed = callback as (snapshot: FuelProjectionSnapshot) => void;
        subscribers.add(typed);
        typed(qualifying);
        return () => subscribers.delete(typed);
      },
    };
    const saveQualifyMax = window.fuelCalculatorBridge
      .saveQualifyMax as ReturnType<typeof vi.fn>;
    const maximum = Math.max(
      ...qualifying.completedLaps.map((lap) => lap.fuelUsed)
    );
    const withoutStorage = instance(0.3, { enableStorage: false });
    const withStorage = instance(0.3);
    renderHook(() =>
      useFuelCalculation(withoutStorage.safetyMargin, withoutStorage.settings)
    );
    await waitFor(() =>
      expect(useFuelStore.getState().qualifyConsumption).toBe(maximum)
    );
    expect(saveQualifyMax).not.toHaveBeenCalled();

    renderHook(() =>
      useFuelCalculation(withStorage.safetyMargin, withStorage.settings)
    );

    await waitFor(() =>
      expect(saveQualifyMax).toHaveBeenCalledWith(
        'new-track',
        'new-car',
        maximum
      )
    );
    await publish(qualifying);
    expect(saveQualifyMax).toHaveBeenCalledOnce();
  });

  it('logs the calculation made from the same projection as its inputs', async () => {
    const settings = instance(0.3);
    renderHook(() =>
      useFuelCalculation(settings.safetyMargin, settings.settings)
    );

    await waitFor(() => expect(disk.logData).toHaveBeenCalled());

    const row = disk.logData.mock.calls[0][0] as {
      inputs: { fuelLevel: number };
      calculation: { fuelLevel: number } | null;
    };
    expect(row.calculation).not.toBeNull();
    expect(row.calculation?.fuelLevel).toBeCloseTo(row.inputs.fuelLevel);
  });

  it('logs with the settings of the instance that asked for the log', async () => {
    const quiet = instance(0.3, { enableLogging: false });
    const logging = instance(2);
    const { result } = renderHook(() => [
      useFuelCalculation(quiet.safetyMargin, quiet.settings),
      useFuelCalculation(logging.safetyMargin, logging.settings),
    ]);

    await waitFor(() => expect(disk.logData).toHaveBeenCalled());

    const row = disk.logData.mock.calls[0][0] as {
      calculation: { fuelToFinish: number } | null;
    };
    expect(row.calculation?.fuelToFinish).toBeCloseTo(
      result.current[1]?.fuelToFinish ?? Number.NaN
    );
    expect(row.calculation?.fuelToFinish).not.toBeCloseTo(
      result.current[0]?.fuelToFinish ?? Number.NaN
    );
  });

  it('never saves when every instance is embedded', async () => {
    const settings = instance(0.3);
    const { result } = renderHook(() => [
      useFuelCalculation(settings.safetyMargin, settings.settings, true),
      useFuelCalculation(settings.safetyMargin, settings.settings, true),
    ]);

    await waitFor(() => expect(result.current[1]).not.toBeNull());
    await waitFor(() => expect(disk.getHistoricalLaps).toHaveBeenCalledOnce());
    await act(async () => {
      await Promise.resolve();
    });
    expect(disk.saveLap).not.toHaveBeenCalled();
    expect(disk.logData).not.toHaveBeenCalled();
  });
});
