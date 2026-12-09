import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveSimulator, IrSdkSourceBridge } from '@irdashies/types';
import type { OverlayManager } from '../../overlayManager';
import logger from '../../logger';

const ipcMain = vi.hoisted(() => ({ on: vi.fn(), handle: vi.fn() }));
vi.mock('electron', () => ({ ipcMain }));

vi.mock('node:child_process', () => ({
  execFile: (
    _file: string,
    _args: string[],
    _options: unknown,
    cb: (error: Error | null, stdout: string) => void
  ) => cb(new Error('no registry'), ''),
}));

vi.mock('../../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// Only ever referenced as a type by setup.ts, but stubbed so the spec does not
// drag the real window manager in.
vi.mock('../../overlayManager', () => ({ OverlayManager: vi.fn() }));

const storage = vi.hoisted(() => ({
  profileId: 'a',
  simulatorFor: {} as Record<string, ActiveSimulator>,
  /** Counts resolutions, so a reconcile that reuses the bridge is still visible. */
  reads: 0,
}));

vi.mock('../../storage/dashboards', () => ({
  getCurrentProfileId: () => storage.profileId,
  getDashboard: (id: string) => {
    storage.reads += 1;
    return { generalSettings: { simulator: storage.simulatorFor[id] } };
  },
}));

const registry = vi.hoisted(() => ({
  built: [] as ActiveSimulator[],
  stopped: [] as ActiveSimulator[],
  failure: undefined as Error | undefined,
  publishFailure: undefined as Error | undefined,
}));

const definitionFor = (id: ActiveSimulator) => ({
  id,
  priority: 0,
  createProbe: vi.fn(),
  loadBridge: () =>
    registry.failure
      ? Promise.reject(registry.failure)
      : Promise.resolve(async () => {
          if (registry.publishFailure) throw registry.publishFailure;
          registry.built.push(id);
          return {
            onTelemetry: () => () => undefined,
            onSessionData: () => () => undefined,
            onRunningState: () => () => undefined,
            stop: () => registry.stopped.push(id),
          } as unknown as IrSdkSourceBridge;
        }),
});

vi.mock('./sims/registry', () => ({
  getAvailableSimulators: (): ActiveSimulator[] => ['iracing', 'lmu'],
  getSimDefinition: (id: ActiveSimulator) => definitionFor(id),
}));

const overlayManager = {
  setActiveSimulator: vi.fn(),
  publishMessage: vi.fn(),
} as unknown as OverlayManager;

const realPlatform = process.platform;

describe('simulator selection across profiles', () => {
  beforeEach(() => {
    // The preference is only honoured on the real-SDK path; the non-Windows
    // fallback builds the mock bridge whatever it says.
    Object.defineProperty(process, 'platform', { value: 'win32' });
    vi.resetModules();
    registry.built = [];
    registry.stopped = [];
    registry.failure = undefined;
    registry.publishFailure = undefined;
    storage.profileId = 'a';
    storage.reads = 0;
    storage.simulatorFor = { a: 'iracing', b: 'lmu' };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(process, 'platform', { value: realPlatform });
  });

  it('logs the underlying bridge loader exception before rethrowing it', async () => {
    const failure = new Error('Bridge module threw while loading');
    registry.failure = failure;
    const { iRacingSDKSetup } = await import('./setup');
    await expect(iRacingSDKSetup(overlayManager)).rejects.toBe(failure);
    expect(logger.error).toHaveBeenCalledWith('Failed to load bridge', failure);
  });

  it('reports a native module that fails to load as a module problem, not a bridge failure', async () => {
    const failure = Object.assign(
      new Error('Native module dependency not found'),
      {
        code: 'ERR_DLOPEN_FAILED',
      }
    );
    registry.failure = failure;
    const { iRacingSDKSetup } = await import('./setup');
    const { getNativeModuleStatus } = await import('./nativeModuleStatus');
    await expect(iRacingSDKSetup(overlayManager)).rejects.toBe(failure);
    expect(logger.error).toHaveBeenCalledWith(
      '[nativeModule] Could not load the iracing telemetry module',
      {
        module: undefined,
        smartAppControl: 'unknown',
        reason: 'Native module dependency not found',
      }
    );
    expect(logger.error).not.toHaveBeenCalledWith(
      'Failed to load bridge',
      failure
    );
    expect(getNativeModuleStatus()).toEqual({
      problems: { iracing: 'failed' },
    });
  });

  it('reports a native module that the starting bridge cannot load, and clears it once it loads', async () => {
    const failure = Object.assign(
      new Error('An Application Control policy has blocked this file.'),
      { code: 'ERR_DLOPEN_FAILED' }
    );
    registry.publishFailure = failure;
    storage.simulatorFor = { a: 'iracing', b: 'iracing' };
    const { iRacingSDKSetup } = await import('./setup');
    const { getNativeModuleStatus } = await import('./nativeModuleStatus');
    const { emitDashboardUpdated } =
      await import('../../storage/dashboardEvents');
    await expect(iRacingSDKSetup(overlayManager)).rejects.toBe(failure);
    expect(logger.warn).toHaveBeenCalledWith(
      '[nativeModule] Windows Application Control blocked the iracing telemetry module',
      { module: undefined, smartAppControl: 'unknown' }
    );
    expect(logger.error).not.toHaveBeenCalledWith(
      'Failed to load bridge',
      failure
    );
    expect(getNativeModuleStatus()).toEqual({
      problems: { iracing: 'blocked' },
    });

    registry.publishFailure = undefined;
    storage.profileId = 'b';
    emitDashboardUpdated({} as never);

    await vi.waitFor(() => expect(registry.built).toEqual(['iracing']));
    expect(getNativeModuleStatus()).toEqual({ problems: {} });
  });

  it('selects the LMU tape on macOS despite an iRacing profile preference', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    vi.stubEnv('IRDASHIES_LMU_REPLAY', 'session.lmudt');
    const { iRacingSDKSetup } = await import('./setup');
    await iRacingSDKSetup(overlayManager);
    expect(registry.built).toEqual(['lmu']);
  });

  it('moves the telemetry source when the active profile pins another sim', async () => {
    // Otherwise the settings window names the new profile's simulator while
    // the previous source keeps feeding the overlays.
    const { iRacingSDKSetup } = await import('./setup');
    const { emitDashboardUpdated } =
      await import('../../storage/dashboardEvents');
    await iRacingSDKSetup(overlayManager);
    expect(registry.built).toEqual(['iracing']);

    storage.profileId = 'b';
    emitDashboardUpdated({} as never);

    await vi.waitFor(() => expect(registry.built).toEqual(['iracing', 'lmu']));
    expect(registry.stopped).toEqual(['iracing']);
  });

  it('leaves the bridge alone for an ordinary settings save', async () => {
    const { iRacingSDKSetup } = await import('./setup');
    const { emitDashboardUpdated } =
      await import('../../storage/dashboardEvents');
    await iRacingSDKSetup(overlayManager);

    const readsBefore = storage.reads;
    emitDashboardUpdated({} as never);
    await Promise.resolve();

    // Not even resolved: a settings save must not reach the bridge at all.
    expect(storage.reads).toBe(readsBefore);
    expect(registry.built).toEqual(['iracing']);
    expect(registry.stopped).toEqual([]);
  });

  it('keeps the bridge when the new profile resolves to the same sim', async () => {
    // The reuse check is what stops a profile switch disconnecting overlays
    // that were already on the right source.
    storage.simulatorFor = { a: 'iracing', b: 'iracing' };
    const { iRacingSDKSetup } = await import('./setup');
    const { emitDashboardUpdated } =
      await import('../../storage/dashboardEvents');
    await iRacingSDKSetup(overlayManager);

    const readsBefore = storage.reads;
    storage.profileId = 'b';
    emitDashboardUpdated({} as never);

    // The reconcile ran and resolved the new profile...
    await vi.waitFor(() => expect(storage.reads).toBeGreaterThan(readsBefore));
    // ...and decided the live bridge was already the one it would have built.
    expect(registry.built).toEqual(['iracing']);
    expect(registry.stopped).toEqual([]);
  });
});
