import { app, BrowserWindow } from 'electron';
import {
  getNativeModuleStatus,
  onNativeModuleStatus,
} from './iracingSdk/nativeModuleStatus';
import { defineRendererSubscriptionBridge } from './defineBridge';

const CHANGED = 'nativeModuleStatus:changed';

export function setupNativeModuleStatusBridge() {
  const subscriptions = defineRendererSubscriptionBridge({
    name: 'nativeModuleStatus',
    isValidKey: (value: unknown): value is 'status' => value === 'status',
    onSubscribe: (sender) => sender.send(CHANGED, getNativeModuleStatus()),
  });
  const isSubscribed = (window: BrowserWindow) =>
    !window.isDestroyed() &&
    subscriptions.registry.has(window.webContents.id, 'status');
  const refresh = (_event: unknown, window: BrowserWindow) => {
    if (isSubscribed(window)) {
      window.webContents.send(CHANGED, getNativeModuleStatus());
    }
  };
  app.on('browser-window-focus', refresh);
  const unsubscribe = onNativeModuleStatus((status) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (isSubscribed(window) && window.isVisible()) {
        window.webContents.send(CHANGED, status);
      }
    }
  });
  return () => {
    unsubscribe();
    app.removeListener('browser-window-focus', refresh);
    subscriptions.dispose();
  };
}
