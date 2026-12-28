import { useEffect, useRef } from 'react';
import logger from '@irdashies/utils/logger';
import { currentHydrationEpoch, useRaceControlStore } from './RaceControlStore';
import { useReplayContextStore } from '../ReplayContextStore/ReplayContextStore';
import { useReplayRebuildStore } from '../ReplayRebuildStore/ReplayRebuildStore';

export const useRaceControlBridge = () => {
  const previewActive = useRef(false);
  const hydrateIncidents = useRaceControlStore((s) => s.hydrateIncidents);
  const addIncident = useRaceControlStore((s) => s.addIncident);
  const clearIncidents = useRaceControlStore((s) => s.clearIncidents);
  const resetForSession = useRaceControlStore((s) => s.resetForSession);

  useEffect(() => {
    if (!window.channelBridge) return;
    const unsubscribeLive = window.channelBridge.subscribe(
      'raceControl.incidents',
      addIncident
    );
    const unsubscribeRebuild = window.channelBridge.subscribe(
      'replay.rebuild.incident',
      (incident) => {
        // Events can beat the throttled status snapshot. Clear only once.
        if (!previewActive.current) resetForSession();
        previewActive.current = true;
        addIncident(incident);
      }
    );
    return () => {
      unsubscribeLive();
      unsubscribeRebuild();
    };
  }, [addIncident, resetForSession]);

  useEffect(() => {
    const bridge = window.raceControlBridge;
    if (!bridge) return;

    let cancelled = false;
    let loadGeneration = 0;
    let lastSessionId: string | undefined;

    const load = () => {
      if (previewActive.current) return;
      const generation = ++loadGeneration;
      // Snapshot the epoch first: if the list is cleared while this request is
      // in flight, the response is stale and gets dropped instead of
      // resurrecting incidents the user just dismissed.
      const epoch = currentHydrationEpoch();
      bridge
        .getIncidents()
        .then((snapshot) => {
          if (
            cancelled ||
            previewActive.current ||
            generation !== loadGeneration
          )
            return;
          // A manual clear while this request was in flight wins over disk.
          if (currentHydrationEpoch() !== epoch) return;
          // An empty ID means disconnected. Preserve the completed session so
          // it remains available for post-race review.
          if (!snapshot.sessionId) return;
          if (
            lastSessionId !== undefined &&
            snapshot.sessionId !== lastSessionId
          ) {
            resetForSession();
          }
          lastSessionId = snapshot.sessionId;
          hydrateIncidents(snapshot.incidents, currentHydrationEpoch());
        })
        .catch((err) =>
          logger.error('[RaceControl] Failed to load incidents', err)
        );
    };

    // Reads whatever session main is on right now, which covers a Gantry
    // opened mid-session. The subscription below only catches later changes.
    load();

    const unsubscribe = window.channelBridge?.subscribe(
      'raceControl.sessionId',
      (sessionId) => {
        // '' means disconnected, not a new session. Leave the list alone so a
        // disconnect doesn't wipe the incidents the user is still reviewing.
        if (!sessionId || sessionId === lastSessionId) return;
        lastSessionId = sessionId;
        // Each session has its own incident file, so the previous session's
        // list must go. This also applies to the first event: the mount-time
        // load may already have hydrated the SubSessionID active when Gantry
        // opened. Incidents detected between here and the response are merged
        // in by `hydrateIncidents` rather than lost.
        resetForSession();
        load();
      }
    );
    // A replay's provenance resolves after its session id. Load once it is
    // archived. Otherwise drop the list, so a SubSessionID 0 test replay never
    // shows events from another test session.
    const unsubscribeReplay = useReplayContextStore.subscribe((state, prev) => {
      const { mode, provenance } = state.snapshot;
      if (mode !== 'replayFile' || provenance === prev.snapshot.provenance) {
        return;
      }
      if (provenance === 'archived' || provenance === 'reconstructed') {
        if (!previewActive.current) resetForSession();
        load();
      } else if (provenance !== 'none') resetForSession();
    });
    const unsubscribeRebuild = useReplayRebuildStore.subscribe(
      (state, prev) => {
        const kind = state.snapshot.status.kind;
        const previous = prev.snapshot.status.kind;
        if (kind === 'preparing' || kind === 'sweeping') {
          if (
            !previewActive.current &&
            (previous === 'idle' || previous === 'done')
          )
            resetForSession();
          previewActive.current = true;
        } else if (
          kind === 'done' &&
          (previous !== 'done' || previewActive.current)
        ) {
          previewActive.current = false;
          resetForSession();
          load();
        } else if (
          kind === 'idle' &&
          (previewActive.current ||
            (previous !== 'idle' && previous !== 'done'))
        ) {
          previewActive.current = false;
          // A disconnect resets the rebuild store to version zero. Keep
          // its visible feed available for post-session review.
          if (
            state.snapshot.version === 0 ||
            (state.snapshot.status.kind === 'idle' &&
              state.snapshot.status.disconnected)
          )
            return;
          resetForSession();
          const provenance =
            useReplayContextStore.getState().snapshot.provenance;
          if (provenance === 'archived' || provenance === 'reconstructed') {
            load();
          }
        }
      }
    );
    const reloadWhenVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', reloadWhenVisible);

    return () => {
      cancelled = true;
      unsubscribe?.();
      unsubscribeReplay();
      unsubscribeRebuild();
      document.removeEventListener('visibilitychange', reloadWhenVisible);
    };
  }, [hydrateIncidents, clearIncidents, resetForSession]);
};
