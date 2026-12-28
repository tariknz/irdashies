import { type ReactNode, useState, useLayoutEffect } from 'react';
import {
  SessionProvider,
  RunningStateProvider,
  useSessionStore,
  useTelemetryStore,
} from '@irdashies/context';
import { InputTraceHistory } from '@irdashies/frontend/components/Input/InputTrace/InputTrace';
import { createPreviewChannelRuntime } from './previewChannelRuntime';
import { createPreviewStorage } from './previewStorage';
import type { createRaceSource } from './raceRecording';
type PreviewSource = ReturnType<typeof createRaceSource>;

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
    const { reference } = source;
    void storage.lapTrace.saveLapTrace(
      reference.trackId,
      reference.carPath,
      'best',
      reference
    );
    window.lapTraceBridge = storage.lapTrace;
    window.raceControlBridge = storage.raceControl;
    source.onSessionData(storage.updateSession);
    const runtime = createPreviewChannelRuntime(source, source.initialFuel);
    window.channelBridge = {
      subscribe(channel, callback, rate) {
        const release = runtime.bridge.subscribe(channel, callback, rate);
        source.refresh();
        return release;
      },
    };
    setBridge(source);
    return () => {
      runtime.dispose();
      source.stop();
      useSessionStore.getState().resetSession();
      useTelemetryStore.getState().resetTelemetry();
    };
  }, [recording]);
  if (!bridge) return null;
  return (
    <RunningStateProvider bridge={bridge}>
      <SessionProvider bridge={bridge} />
      <InputTraceHistory.Provider value={bridge.getInputHistory}>
        {children}
      </InputTraceHistory.Provider>
    </RunningStateProvider>
  );
}
