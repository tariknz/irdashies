import { SIMULATOR_IDS, type ActiveSimulator } from './simulators';

export const NATIVE_MODULE_PROBLEMS = ['blocked', 'failed'] as const;
export type NativeModuleProblem = (typeof NATIVE_MODULE_PROBLEMS)[number];

export interface NativeModuleStatus {
  problems: Partial<Record<ActiveSimulator, NativeModuleProblem>>;
}

export interface NativeModuleStatusBridge {
  onStatus(callback: (status: NativeModuleStatus) => void): () => void;
}

export const parseNativeModuleStatus = (
  value: unknown
): NativeModuleStatus | undefined => {
  if (!value || typeof value !== 'object' || !('problems' in value)) {
    return undefined;
  }
  const { problems } = value;
  if (!problems || typeof problems !== 'object' || Array.isArray(problems)) {
    return undefined;
  }
  const parsed: NativeModuleStatus['problems'] = {};
  for (const [simulator, problem] of Object.entries(problems)) {
    if (
      !(SIMULATOR_IDS as readonly string[]).includes(simulator) ||
      !(NATIVE_MODULE_PROBLEMS as readonly unknown[]).includes(problem)
    ) {
      return undefined;
    }
    parsed[simulator as ActiveSimulator] = problem as NativeModuleProblem;
  }
  return { problems: parsed };
};
