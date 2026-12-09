import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';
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

const POLICY_BLOCK =
  /\berror: (?:1260|4551)\b|application control polic|smart app control|blocked by group policy/i;
const UNRELATED_LOAD_FAILURE =
  /could not be found|not a valid win32 application|initialization routine failed|\berror: (?:126|127|193|1114)\b/i;
const MODULE_PATH = /(?:\\\\\?\\)?[A-Za-z]:\\[^\r\n]*?\.(?:node|dll|exe)\b/gi;
const PATH_START = /\\\\\?\\|[A-Za-z]:\\/;

let smartAppControl: Promise<SmartAppControlState> | undefined;
let problems: NativeModuleStatus['problems'] = {};
const loggedProblems = new Set<string>();
const reportedErrors = new WeakSet<object>();
const events = new EventEmitter();

const regExecutable = () =>
  path.win32.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'reg.exe'
  );

export const readSmartAppControlState = (
  platform: NodeJS.Platform = process.platform
): Promise<SmartAppControlState> =>
  (smartAppControl ??= new Promise((resolve) => {
    if (platform !== 'win32') {
      resolve('unknown');
      return;
    }
    try {
      execFile(
        regExecutable(),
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
    } catch {
      resolve('unknown');
    }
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
): NativeModuleProblem => {
  if (POLICY_BLOCK.test(message)) return 'blocked';
  if (UNRELATED_LOAD_FAILURE.test(message)) return 'failed';
  return smartAppControlState === 'on' ? 'blocked' : 'failed';
};

const moduleName = (message: string): string | undefined =>
  /([\w-]+\.node)\b/.exec(message)?.[1];

const systemMessage = (message: string): string =>
  message
    .split(/\r?\n/)
    .map((line) => line.replace(MODULE_PATH, '').split(PATH_START)[0].trim())
    .find((line) => line.length > 0) ?? '';

export const getNativeModuleStatus = (): NativeModuleStatus => ({
  problems: { ...problems },
});

const publishStatus = () => {
  try {
    events.emit('status', getNativeModuleStatus());
  } catch (error) {
    logger.error('[nativeModule] A status listener failed', error);
  }
};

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

  const logKey = `${simulator}:${problem}`;
  if (!loggedProblems.has(logKey)) {
    loggedProblems.add(logKey);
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
    publishStatus();
  }
  return true;
};

export const clearNativeModuleProblem = (simulator: ActiveSimulator): void => {
  if (problems[simulator] === undefined) return;
  problems = Object.fromEntries(
    Object.entries(problems).filter(([id]) => id !== simulator)
  );
  publishStatus();
};

export const resetNativeModuleStatus = (): void => {
  smartAppControl = undefined;
  loggedProblems.clear();
  problems = {};
};
