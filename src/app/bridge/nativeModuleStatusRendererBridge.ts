import {
  parseNativeModuleStatus,
  type NativeModuleStatusBridge,
} from '../../types/nativeModuleStatus';
import { createSharedSubscription, defineBridge } from './defineBridge';

export const exposeNativeModuleStatusBridge = () =>
  defineBridge<NativeModuleStatusBridge>('nativeModuleStatusBridge', {
    onStatus: createSharedSubscription({
      name: 'nativeModuleStatus',
      key: 'status',
      channel: 'nativeModuleStatus:changed',
      parse: parseNativeModuleStatus,
      label: '[NativeModule] Status',
    }),
  });
