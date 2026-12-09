import { useEffect, useState } from 'react';
import { WarningCircleIcon } from '@phosphor-icons/react';
import {
  SIMULATOR_IDS,
  SIMULATOR_LABELS,
  type NativeModuleProblem,
  type NativeModuleStatus,
} from '@irdashies/types';

const listSimulators = (labels: string[]) =>
  labels.length > 1
    ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
    : labels[0];

const COPY: Record<
  NativeModuleProblem,
  (names: string, modules: string) => { title: string; body: string }
> = {
  blocked: (names, modules) => ({
    title: `Windows blocked ${names} telemetry`,
    body: `Smart App Control or an application control policy stopped irDashies from loading its ${names} ${modules}, so overlays cannot show ${names} data. Installing the latest irDashies update may fix this. Otherwise, check App & browser control in Windows Security.`,
  }),
  failed: (names, modules) => ({
    title: `${names} telemetry could not be loaded`,
    body: `irDashies could not load its ${names} ${modules}, so overlays cannot show ${names} data. Reinstall irDashies, and check whether your antivirus quarantined it.`,
  }),
};

export const NativeModuleStatusNotice = () => {
  const [problems, setProblems] = useState<NativeModuleStatus['problems']>({});
  useEffect(
    () =>
      window.nativeModuleStatusBridge?.onStatus((status) => {
        setProblems(status.problems);
      }),
    []
  );

  return (['blocked', 'failed'] as const).map((problem) => {
    const labels = SIMULATOR_IDS.filter(
      (simulator) => problems[simulator] === problem
    ).map((simulator) => SIMULATOR_LABELS[simulator]);
    if (labels.length === 0) return null;
    const { title, body } = COPY[problem](
      listSimulators(labels),
      labels.length > 1 ? 'telemetry modules' : 'telemetry module'
    );
    return (
      <div
        key={problem}
        role="alert"
        className="flex shrink-0 items-start gap-3 rounded-md border border-amber-500/50 bg-amber-950/60 p-3 text-amber-100"
      >
        <WarningCircleIcon size={22} className="shrink-0" />
        <div>
          <p className="font-semibold">{title}</p>
          <p className="text-sm">{body}</p>
        </div>
      </div>
    );
  });
};
