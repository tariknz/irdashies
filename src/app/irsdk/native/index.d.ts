import {
  BroadcastMessages,
  CameraState,
  ChatCommand,
  FFBCommand,
  PitCommand,
  ReloadTexturesCommand,
  ReplayPositionCommand,
  ReplaySearchCommand,
  ReplayStateCommand,
  TelemetryCommand,
  VideoCaptureCommand,
  TelemetryVariable,
  TelemetryVarList,
} from '../../../types/irSdk';
import type { TapeReplayStatus } from '@irdashies/types';

type TelemetryTypesDict = Record<string, number>;

export type NativeTelemetryDataView = {
  [K in keyof TelemetryVarList]: Omit<TelemetryVarList[K], 'value'> & {
    value: Uint8Array;
  };
};

export interface FrameStats {
  captured: number;
  skipped: number;
  overflow: number;
  sampledOut: number;
}

export interface INativeSDK {
  startFrameWaiter?(hz: number, wake: () => void): boolean;
  setFrameRate?(hz: number): void;
  /** One queued frame, empty queue, or disconnect boundary. */
  readFrame?(): 1 | 0 | -1;
  takeFrameStats?(): FrameStats | undefined;
  getTapeReplayStatus?: () => TapeReplayStatus;
  seekTapeReplay?: (seconds: number) => boolean;
  setTapeReplaySpeed?: (speed: number) => boolean;
  setTapeReplayPaused?: (paused: boolean) => boolean;
  readonly currDataVersion: number;
  enableLogging: boolean;

  // Main API
  // Control
  startSDK(): boolean;
  stopSDK(): void;

  isRunning(): boolean;
  waitForData(timeout?: number): boolean;
  getSessionData(): string; // full yaml
  /** The SDK's session revision, without copying the session text. */
  getSessionVersionNum?(): number;
  getTelemetryData(): TelemetryVarList;
  getTelemetryDataView?: () => NativeTelemetryDataView;

  getTelemetryVariable<T extends boolean | number | string>(
    indexOrName: number | string
  ): TelemetryVariable<T[]>;

  // Broadcast command overloads
  // This is handled in the cpp side so no need to mess with it in js
  broadcast(
    message:
      BroadcastMessages.CameraSwitchPos | BroadcastMessages.CameraSwitchNum,
    driverOrPos: number,
    group: number,
    camera: number
  ): void;
  broadcast(
    message: BroadcastMessages.CameraSetState,
    state: CameraState
  ): void;
  broadcast(
    message:
      | BroadcastMessages.ReplaySetPlaySpeed
      | BroadcastMessages.ReplaySearchSessionTime,
    speedOrSession: number,
    slowMotionOrTime: number
  ): void;
  broadcast(
    message: BroadcastMessages.ReplaySetPlayPosition,
    pos: ReplayPositionCommand,
    frame: number
  ): void;
  broadcast(
    message: BroadcastMessages.ReplaySearch,
    mode: ReplaySearchCommand
  ): void;
  broadcast(
    message: BroadcastMessages.ReplaySetState,
    state: ReplayStateCommand
  ): void;
  broadcast(
    message: BroadcastMessages.ReloadTextures,
    command: ReloadTexturesCommand,
    carIndex?: number
  ): void;
  broadcast(
    message: BroadcastMessages.ChatCommand,
    command: ChatCommand,
    macro?: number
  ): void;
  broadcast(
    message: BroadcastMessages.PitCommand,
    command: PitCommand,
    param?: number
  ): void;
  broadcast(
    message: BroadcastMessages.TelemCommand,
    command: TelemetryCommand
  ): void;
  broadcast(
    message: BroadcastMessages.FFBCommand,
    command: FFBCommand,
    value: number
  ): void;
  broadcast(
    message: BroadcastMessages.VideoCapture,
    command: VideoCaptureCommand
  ): void;
}

export class NativeSDK implements INativeSDK {
  public startFrameWaiter?: INativeSDK['startFrameWaiter'];
  public setFrameRate?: INativeSDK['setFrameRate'];
  public readFrame?: INativeSDK['readFrame'];
  public takeFrameStats?: INativeSDK['takeFrameStats'];
  public getTapeReplayStatus?: () => TapeReplayStatus;
  public seekTapeReplay?: (seconds: number) => boolean;
  public setTapeReplaySpeed?: (speed: number) => boolean;
  public setTapeReplayPaused?: (paused: boolean) => boolean;
  public readonly currDataVersion: number;

  public enableLogging: boolean;

  constructor();

  // Main API
  // Control
  public startSDK(): boolean;

  public stopSDK(): void;

  public isRunning(): boolean;

  public waitForData(timeout?: number): boolean;

  public getSessionData(): string; // full yaml

  public getSessionVersionNum?(): number;

  public getTelemetryData(): TelemetryVarList;
  public getTelemetryDataView?: () => NativeTelemetryDataView;

  public getTelemetryVariable<T extends number | boolean | string>(
    indexOrName: number | string
  ): TelemetryVariable<T[]>;

  // Private helpers
  public __getTelemetryTypes(): TelemetryTypesDict;

  // Broadcast command overloads
  // This is handled in the cpp side so no need to mess with it in js
  public broadcast(
    message:
      BroadcastMessages.CameraSwitchPos | BroadcastMessages.CameraSwitchNum,
    driverOrPos: number,
    group: number,
    camera: number
  ): void;

  public broadcast(
    message: BroadcastMessages.CameraSetState,
    state: CameraState
  ): void;

  public broadcast(
    message:
      | BroadcastMessages.ReplaySetPlaySpeed
      | BroadcastMessages.ReplaySearchSessionTime,
    speedOrSession: number,
    slowMotionOrTime: number
  ): void;

  public broadcast(
    message: BroadcastMessages.ReplaySetPlayPosition,
    pos: ReplayPositionCommand,
    frame: number
  ): void;

  public broadcast(
    message: BroadcastMessages.ReplaySearch,
    mode: ReplaySearchCommand
  ): void;

  public broadcast(
    message: BroadcastMessages.ReplaySetState,
    state: ReplayStateCommand
  ): void;

  public broadcast(
    message: BroadcastMessages.ReloadTextures,
    command: ReloadTexturesCommand,
    carIndex?: number
  ): void;

  public broadcast(
    message: BroadcastMessages.ChatCommand,
    command: ChatCommand,
    macro?: number
  ): void;

  public broadcast(
    message: BroadcastMessages.PitCommand,
    command: PitCommand,
    param?: number
  ): void;

  public broadcast(
    message: BroadcastMessages.TelemCommand,
    command: TelemetryCommand
  ): void;

  public broadcast(
    message: BroadcastMessages.FFBCommand,
    command: FFBCommand,
    value: number
  ): void;

  public broadcast(
    message: BroadcastMessages.VideoCapture,
    command: VideoCaptureCommand
  ): void;
}
