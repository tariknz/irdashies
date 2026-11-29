import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { IrSdkBridge } from '@irdashies/types';
import logger from '@irdashies/utils/logger';

interface RunningStateContextProps {
  running: boolean;
}

type RunningStateSource = Pick<
  IrSdkBridge,
  'onRunningState' | 'getRunningState'
>;

interface RunningStateProviderProps {
  bridge: RunningStateSource | Promise<RunningStateSource>;
  children: ReactNode;
}

const RunningStateContext = createContext<RunningStateContextProps | undefined>(
  undefined
);

export const RunningStateProvider = ({
  bridge,
  children,
}: RunningStateProviderProps) => {
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | undefined;

    const attach = (resolved: RunningStateSource) => {
      if (cancelled) return;
      let sawChange = false;

      unsub = resolved.onRunningState((isRunning) => {
        if (cancelled) return;
        sawChange = true;
        setRunning(isRunning);
      });

      // Only changes are published, so a window opened mid-session would sit on
      // the initial `false` until the sim next started or stopped. A push from
      // the main process cannot fix this: the page's load event still precedes
      // this subscription, and nothing buffers a message sent before it.
      resolved
        .getRunningState?.()
        .then((isRunning) => {
          if (cancelled || sawChange || typeof isRunning !== 'boolean') return;
          setRunning(isRunning);
        })
        .catch((error) =>
          logger.warn('Failed to read the initial running state', error)
        );
    };

    if (bridge instanceof Promise) {
      void bridge
        .then(attach)
        .catch((error) =>
          logger.warn('Failed to subscribe to the running state', error)
        );
    } else {
      attach(bridge);
    }

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [bridge]);

  return (
    <RunningStateContext.Provider value={{ running }}>
      {children}
    </RunningStateContext.Provider>
  );
};

export const useRunningState = (): RunningStateContextProps => {
  const context = useContext(RunningStateContext);
  if (!context) {
    throw new Error(
      'useRunningState must be used within a RunningStateProvider'
    );
  }
  return context;
};
