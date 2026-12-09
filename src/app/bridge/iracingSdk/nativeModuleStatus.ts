import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type {
  ActiveSimulator,
  NativeModuleProblem,
  NativeModuleStatus,
} from '@irdashies/types';
import logger from '../../logger';

export type SmartAppControlState = 'on' | 'evaluation' | 'off' | 'unknown';

const SMART_APP_CONTROL_KEY =
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy';
const SMART_APP_CONTROL_VALUE = 'VerifiedAndReputablePolicyState';
const SMART_APP_CONTROL_STATES: Record<number, SmartAppControlState> = {
  0: 'off',
  1: 'on',
  2: 'evaluation',
};

const SYSTEM_INTEGRITY_POLICY_VIOLATION = /\berror: 4551\b/;
const APPLICATION_CONTROL_POLICY = /application control polic/i;

let smartAppControl: Promise<SmartAppControlState> | undefined;
let problems: NativeModuleStatus['problems'] = {};
const loggedSimulators = new Set<ActiveSimulator>();
const reportedErrors = new WeakSet<object>();
const events = new EventEmitter();

export const readSmartAppControlState = (
  platform: NodeJS.Platform = process.platform
): Promise<SmartAppControlState> =>
  (smartAppControl ??= new Promise((resolve) => {
    if (platform !== 'win32') {
      resolve('unknown');
      return;
    }
    execFile(
      'reg',
      ['query', SMART_APP_CONTROL_KEY, '/v', SMART_APP_CONTROL_VALUE],
      { windowsHide: true, timeout: 2000 },
      (error, stdout) => {
        const match = error ? null : /0x([0-9a-f]+)/i.exec(String(stdout));
        resolve(
          (match && SMART_APP_CONTROL_STATES[parseInt(match[1], 16)]) ||
            'unknown'
        );
      }
    );
  }));

export const isNativeModuleLoadError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as NodeJS.ErrnoException).code === 'ERR_DLOPEN_FAILED';

const messageOf = (error: unknown): string =>
  String((error as Error)?.message ?? '');

export const classifyNativeModuleError = (
  message: string,
  smartAppControlState: SmartAppControlState
): NativeModuleProblem =>
  SYSTEM_INTEGRITY_POLICY_VIOLATION.test(message) ||
  APPLICATION_CONTROL_POLICY.test(message) ||
  smartAppControlState === 'on'
    ? 'blocked'
    : 'failed';

const moduleName = (message: string): string | undefined =>
  /([\w-]+\.node)\b/.exec(message)?.[1];

const systemMessage = (message: string): string =>
  message.split(/\r?\n|\\\\\?\\|[A-Za-z]:\\/)[0].trim();

export const getNativeModuleStatus = (): NativeModuleStatus => ({
  problems: { ...problems },
});

export const onNativeModuleStatus = (
  callback: (status: NativeModuleStatus) => void
): (() => void) => {
  events.on('status', callback);
  return () => events.off('status', callback);
};

export const wasNativeModuleErrorReported = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && reportedErrors.has(error);

export const reportNativeModuleError = async (
  simulator: ActiveSimulator,
  error: unknown
): Promise<boolean> => {
  if (!isNativeModuleLoadError(error)) return false;
  reportedErrors.add(error as object);

  const message = messageOf(error);
  const smartAppControlState = await readSmartAppControlState();
  const problem = classifyNativeModuleError(message, smartAppControlState);

  if (!loggedSimulators.has(simulator)) {
    loggedSimulators.add(simulator);
    const details = {
      module: moduleName(message),
      smartAppControl: smartAppControlState,
    };
    if (problem === 'blocked') {
      logger.warn(
        `[nativeModule] Windows Application Control blocked the ${simulator} telemetry module`,
        details
      );
    } else {
      logger.error(
        `[nativeModule] Could not load the ${simulator} telemetry module`,
        { ...details, reason: systemMessage(message) }
      );
    }
  }

  if (problems[simulator] !== problem) {
    problems = { ...problems, [simulator]: problem };
    events.emit('status', getNativeModuleStatus());
  }
  return true;
};

export const resetNativeModuleStatus = (): void => {
  smartAppControl = undefined;
  loggedSimulators.clear();
  problems = {};
};
