import { type ReactNode, useState, useLayoutEffect } from 'react';
import {
  SessionProvider,
  RunningStateProvider,
  useSessionStore,
  useTelemetryStore,
} from '@irdashies/context';
import type { IrSdkSourceBridge } from '@irdashies/types';
import { createPreviewChannelRuntime } from './previewChannelRuntime';
import { createPreviewStorage } from './previewStorage';

type PreviewSource = Pick<
  IrSdkSourceBridge,
  'onRunningState' | 'onSessionData' | 'onTelemetry' | 'stop'
>;

interface LivePreviewProviderProps {
  recording: PreviewSource;
  children: ReactNode;
}

export function LivePreviewProvider({
  recording,
  children,
}: LivePreviewProviderProps) {
  const [bridge, setBridge] = useState<PreviewSource>();
  // Install the bridge before child widgets subscribe. Each clip owns its
  // processors so a cut or loop cannot carry over speeds or input history.
  useLayoutEffect(() => {
    const source = recording;
    const storage = createPreviewStorage();
    window.fuelCalculatorBridge = storage.fuel;
    window.lapTraceBridge = storage.lapTrace;
    window.raceControlBridge = storage.raceControl;
    const stopSession = source.onSessionData(storage.updateSession);
    const runtime = createPreviewChannelRuntime(source);
    window.channelBridge = runtime.bridge;
    setBridge(source);
    return () => {
      runtime.dispose();
      stopSession?.();
      source.stop();
      useSessionStore.getState().resetSession();
      useTelemetryStore.getState().resetTelemetry();
    };
  }, [recording]);
  if (!bridge) return null;
  return (
    <RunningStateProvider bridge={bridge}>
      <SessionProvider bridge={bridge} />
      {children}
    </RunningStateProvider>
  );
}
