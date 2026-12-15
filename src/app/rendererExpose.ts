import { ipcRenderer } from 'electron';
import type {
  LogBridge,
  LogLevel,
  PitLaneBridge,
  PitLaneTrackData,
  TrackNotesBridge,
  ProfileSwitchBridge,
  ProfileTransition,
} from '@irdashies/types';
import { defineBridge } from './bridge/defineBridge';

export function exposeInMainWorld() {
  const logBridge: LogBridge = {
    log: (level: LogLevel, ...args: unknown[]) =>
      ipcRenderer.send('log', level, ...args),
  };

  defineBridge<LogBridge>('logBridge', logBridge);

  defineBridge<NonNullable<Window['globalKey']>>('globalKey', {
    onToggle: (cb: (hide: boolean) => void) => {
      const listener = (_: Electron.IpcRendererEvent, hide: boolean) =>
        cb(hide);
      ipcRenderer.on('global-toggle-hide', listener);
      return () => ipcRenderer.removeListener('global-toggle-hide', listener);
    },
    onWidgetToggle: (cb: (widgetId: string, hide: boolean) => void) => {
      let active = true;
      const seen = new Set<string>();
      const listener = (
        _: Electron.IpcRendererEvent,
        widgetId: string,
        hide: boolean
      ) => {
        seen.add(widgetId);
        cb(widgetId, hide);
      };
      ipcRenderer.on('widget-toggle-hide', listener);
      // Replay widgets already hidden, so remounted overlays stay hidden.
      // Live events that beat the reply win over its stale snapshot.
      ipcRenderer
        .invoke('widgetVisibility:getHidden')
        .then((ids: string[]) =>
          ids.forEach((id) => active && !seen.has(id) && cb(id, true))
        )
        .catch(() => undefined);
      return () => {
        active = false;
        ipcRenderer.removeListener('widget-toggle-hide', listener);
      };
    },
  });

  let pendingTransition: ProfileTransition | undefined;
  ipcRenderer.on('profileTransition', (_event, data: ProfileTransition) => {
    pendingTransition = data.hidden ? data : undefined;
  });
  defineBridge<ProfileSwitchBridge>('profileSwitch', {
    onTransition: (cb) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: ProfileTransition
      ) => cb(data);
      ipcRenderer.on('profileTransition', listener);
      if (pendingTransition) cb(pendingTransition);
      return () => ipcRenderer.removeListener('profileTransition', listener);
    },
  });

  const pitLaneBridge: PitLaneBridge = {
    getPitLaneData: (trackId: string) =>
      ipcRenderer.invoke('pitLane:getData', trackId),
    updatePitLaneData: (
      trackId,
      data: Partial<PitLaneTrackData>,
      revision,
      sourceId
    ) =>
      ipcRenderer.invoke(
        'pitLane:updateData',
        trackId,
        data,
        revision,
        sourceId
      ),
    getCurrentTrackPitLaneInfo: () =>
      ipcRenderer.invoke('pitLane:getCurrentTrack'),
    resetPitLaneData: (trackId) =>
      ipcRenderer.invoke('pitLane:resetData', trackId),
    openPitLaneDataFile: () => ipcRenderer.invoke('pitLane:openFile'),
    reloadPitLaneDataFile: () => ipcRenderer.invoke('pitLane:reloadFile'),
  };

  defineBridge<PitLaneBridge>('pitLaneBridge', pitLaneBridge);

  const trackNotesBridge: TrackNotesBridge = {
    getNotes: () => ipcRenderer.invoke('trackNotes:get'),
    saveNotes: (notes) => ipcRenderer.invoke('trackNotes:save', notes),
  };
  defineBridge<TrackNotesBridge>('trackNotesBridge', trackNotesBridge);
}
