import { useEffect } from 'react';
import { create } from 'zustand';
import type { LeagueBridge, LeagueSettings } from '@irdashies/types';
import logger from '@irdashies/utils/logger';

interface LeagueStore {
  settings: LeagueSettings | null;
  setSettings: (settings: LeagueSettings) => void;
}

export const useLeagueStore = create<LeagueStore>((set) => ({
  settings: null,
  setSettings: (settings) => set({ settings }),
}));

let connections = 0;
let disconnect: (() => void) | null = null;

export function connectLeagueBridge(
  bridge: LeagueBridge | undefined = window.leagueBridge
): () => void {
  if (!bridge) return () => undefined;
  connections += 1;
  if (connections === 1) {
    const { setSettings } = useLeagueStore.getState();
    let active = true;
    let pushed = false;
    const unsubscribe = bridge.onSettingsChanged((settings) => {
      pushed = true;
      if (active) setSettings(settings);
    });
    bridge
      .getSettings()
      .then((settings) => {
        if (active && !pushed) setSettings(settings);
      })
      .catch((err) => logger.error('[League] Failed to load settings', err));
    disconnect = () => {
      active = false;
      unsubscribe();
    };
  }
  return () => {
    connections -= 1;
    if (connections === 0) {
      disconnect?.();
      disconnect = null;
    }
  };
}

export function useLeagueSettings(
  bridge: LeagueBridge | undefined = window.leagueBridge
): LeagueSettings | null {
  useEffect(() => connectLeagueBridge(bridge), [bridge]);
  return useLeagueStore((state) => state.settings);
}
