import { useEffect } from 'react';
import type { ChannelBridge } from '@irdashies/types';
import { useSessionDrivers } from '../SessionStore/SessionStore';
import { useReferenceLapStore } from './ReferenceLapStore';

/** Mirrors main-process reference-lap snapshots into the compatibility store. */
export const useReferenceLapStoreUpdater = (
  bridge: ChannelBridge | undefined = window.channelBridge
) => {
  const drivers = useSessionDrivers();
  useEffect(() => {
    const simClassByCarIdx = new Map<number, number>();
    for (const driver of drivers ?? []) {
      if (driver.SimCarClassID !== undefined)
        simClassByCarIdx.set(driver.CarIdx, driver.SimCarClassID);
    }
    useReferenceLapStore.setState({ simClassByCarIdx });
  }, [drivers]);
  useEffect(() => {
    if (!bridge) return;
    const unsubscribe = bridge.subscribe(
      'reference-laps.snapshot',
      (snapshot) => {
        useReferenceLapStore.setState({
          bestLaps: new Map(snapshot.bestLaps),
          persistedLaps: new Map(snapshot.persistedLaps),
        });
      }
    );
    return () => {
      unsubscribe();
      useReferenceLapStore.getState().completeSession();
    };
  }, [bridge]);
};
