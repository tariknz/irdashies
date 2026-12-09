import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  execFile: mocks.execFile,
  default: { execFile: mocks.execFile },
}));
vi.mock('../../logger', () => ({
  default: { warn: mocks.warn, error: mocks.error },
}));

import {
  classifyNativeModuleError,
  clearNativeModuleProblem,
  getNativeModuleStatus,
  onNativeModuleStatus,
  readSmartAppControlState,
  reportNativeModuleError,
  resetNativeModuleStatus,
  wasNativeModuleErrorReported,
} from './nativeModuleStatus';

type ExecCallback = (error: Error | null, stdout: string) => void;

const registryAnswer = (stdout: string | Error) =>
  mocks.execFile.mockImplementation(
    (_file: string, _args: string[], _options: unknown, cb: ExecCallback) =>
      stdout instanceof Error ? cb(stdout, '') : cb(null, stdout)
  );

const policyState = (value: number) =>
  `\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy\r\n    VerifiedAndReputablePolicyState    REG_DWORD    0x${value}\r\n`;

const dlopenError = (message: string) =>
  Object.assign(new Error(message), { code: 'ERR_DLOPEN_FAILED' });

const ADDON_PATH =
  '\\\\?\\C:\\Users\\someone\\AppData\\Local\\irdashies\\app-3.1.1\\resources\\app.asar.unpacked\\.vite\\build\\Release\\irsdk_node.node';

const realPlatform = process.platform;

describe('nativeModuleStatus', () => {
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    resetNativeModuleStatus();
    Object.defineProperty(process, 'platform', { value: 'win32' });
    registryAnswer(new Error('reg failed'));
  });

  it.each([
    [0, 'off'],
    [1, 'on'],
    [2, 'evaluation'],
    [7, 'unknown'],
  ])('reads Smart App Control state %i as %s', async (value, state) => {
    registryAnswer(policyState(value));
    await expect(readSmartAppControlState('win32')).resolves.toBe(state);
  });

  it('treats an unreadable registry or another platform as unknown', async () => {
    await expect(readSmartAppControlState('win32')).resolves.toBe('unknown');
    resetNativeModuleStatus();
    await expect(readSmartAppControlState('darwin')).resolves.toBe('unknown');
    expect(mocks.execFile).toHaveBeenCalledOnce();
  });

  it.each([
    ['An Application Control policy has blocked this file.', 'off', 'blocked'],
    ['error: 4551', 'unknown', 'blocked'],
    [
      'Eine Anwendungssteuerungsrichtlinie hat diese Datei blockiert.',
      'on',
      'blocked',
    ],
    [
      'Eine Anwendungssteuerungsrichtlinie hat diese Datei blockiert.',
      'off',
      'failed',
    ],
    ['The specified module could not be found.', 'evaluation', 'failed'],
    ['The specified module could not be found.', 'on', 'failed'],
    ['%1 is not a valid Win32 application.', 'on', 'failed'],
    [
      'This program is blocked by group policy. For more information, contact your system administrator.',
      'off',
      'blocked',
    ],
    ['error: 1260', 'unknown', 'blocked'],
    [
      'The Smart App Control policy has blocked this file.',
      'unknown',
      'blocked',
    ],
  ] as const)(
    'classifies "%s" with Smart App Control %s as %s',
    (message, state, problem) => {
      expect(classifyNativeModuleError(message, state)).toBe(problem);
    }
  );

  it('reads the policy as unknown when reg cannot be started', async () => {
    mocks.execFile.mockImplementation(() => {
      throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' });
    });
    await expect(readSmartAppControlState('win32')).resolves.toBe('unknown');
    await expect(
      reportNativeModuleError('iracing', dlopenError('error: 4551'))
    ).resolves.toBe(true);
    expect(getNativeModuleStatus()).toEqual({
      problems: { iracing: 'blocked' },
    });
  });

  it('queries reg from the Windows system directory', async () => {
    await readSmartAppControlState('win32');
    expect(mocks.execFile.mock.calls[0][0]).toMatch(
      /[\\/]System32[\\/]reg\.exe$/i
    );
  });

  it('ignores errors that are not native module load failures', async () => {
    const error = new Error('boom');
    await expect(reportNativeModuleError('iracing', error)).resolves.toBe(
      false
    );
    expect(wasNativeModuleErrorReported(error)).toBe(false);
    expect(mocks.warn).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('logs a blocked module once per simulator with no user path', async () => {
    const listener = vi.fn();
    const unsubscribe = onNativeModuleStatus(listener);
    const first = dlopenError(
      `An Application Control policy has blocked this file.\r\n${ADDON_PATH}`
    );

    await expect(reportNativeModuleError('iracing', first)).resolves.toBe(true);
    await reportNativeModuleError('iracing', dlopenError(first.message));

    expect(mocks.warn).toHaveBeenCalledExactlyOnceWith(
      '[nativeModule] Windows Application Control blocked the iracing telemetry module',
      { module: 'irsdk_node.node', smartAppControl: 'unknown' }
    );
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('someone');
    expect(wasNativeModuleErrorReported(first)).toBe(true);
    expect(listener).toHaveBeenCalledExactlyOnceWith({
      problems: { iracing: 'blocked' },
    });
    expect(getNativeModuleStatus()).toEqual({
      problems: { iracing: 'blocked' },
    });
    unsubscribe();
  });

  it('logs any other load failure as an error with the system reason only', async () => {
    registryAnswer(policyState(0));
    await reportNativeModuleError(
      'lmu',
      dlopenError(
        `The specified module could not be found.\r\n${ADDON_PATH.replace('irsdk_node', 'lmu_node')}`
      )
    );

    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
      '[nativeModule] Could not load the lmu telemetry module',
      {
        module: 'lmu_node.node',
        smartAppControl: 'off',
        reason: 'The specified module could not be found.',
      }
    );
    expect(getNativeModuleStatus()).toEqual({ problems: { lmu: 'failed' } });
  });

  it('keeps the reason when the system message starts with the module path', async () => {
    await reportNativeModuleError(
      'iracing',
      dlopenError(
        `${ADDON_PATH} is not a valid Win32 application.\r\n${ADDON_PATH}`
      )
    );
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
      '[nativeModule] Could not load the iracing telemetry module',
      {
        module: 'irsdk_node.node',
        smartAppControl: 'unknown',
        reason: 'is not a valid Win32 application.',
      }
    );
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('someone');
  });

  it('keeps the error number when the system message has no text', async () => {
    registryAnswer(policyState(0));
    await reportNativeModuleError(
      'iracing',
      dlopenError(`error: 1114${ADDON_PATH}`)
    );
    expect(mocks.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reason: 'error: 1114' })
    );
  });

  it('logs a different problem for the same simulator', async () => {
    await reportNativeModuleError(
      'iracing',
      dlopenError('The specified module could not be found.')
    );
    await reportNativeModuleError('iracing', dlopenError('error: 4551'));
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.warn).toHaveBeenCalledOnce();
    expect(getNativeModuleStatus()).toEqual({
      problems: { iracing: 'blocked' },
    });
  });

  it('clears a simulator once its module loads', async () => {
    const listener = vi.fn();
    const unsubscribe = onNativeModuleStatus(listener);
    clearNativeModuleProblem('iracing');
    expect(listener).not.toHaveBeenCalled();

    await reportNativeModuleError('iracing', dlopenError('error: 4551'));
    await reportNativeModuleError(
      'lmu',
      dlopenError('The specified module could not be found.')
    );
    clearNativeModuleProblem('iracing');

    expect(listener).toHaveBeenLastCalledWith({ problems: { lmu: 'failed' } });
    expect(getNativeModuleStatus()).toEqual({ problems: { lmu: 'failed' } });
    unsubscribe();
  });

  it('still records the problem when a status listener throws', async () => {
    const unsubscribe = onNativeModuleStatus(() => {
      throw new Error('listener failed');
    });
    await expect(
      reportNativeModuleError('iracing', dlopenError('error: 4551'))
    ).resolves.toBe(true);
    expect(getNativeModuleStatus()).toEqual({
      problems: { iracing: 'blocked' },
    });
    unsubscribe();
  });

  it('reads the policy as blocked when the message is localized and Smart App Control is on', async () => {
    registryAnswer(policyState(1));
    await reportNativeModuleError(
      'iracing',
      dlopenError(
        `Z\u00e1sada \u0159\u00edzen\u00ed aplikac\u00ed tento soubor zablokovala.\r\n${ADDON_PATH}`
      )
    );
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.stringContaining('blocked the iracing'),
      { module: 'irsdk_node.node', smartAppControl: 'on' }
    );
    expect(getNativeModuleStatus().problems.iracing).toBe('blocked');
  });
});
