import {
  ReplayPositionCommand,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import type { ChannelBus } from '../bridge/channelBus';
import type { SessionLifecycle } from '../sessionLifecycle';
import { ReplayTimecodeProcessor } from './ReplayTimecodeProcessor';
import { getCurrentBridge, onBridgeChanged } from '../bridge/iracingSdk/setup';
import logger from '../logger';

const CHANNEL = 'replay.timecode';

/**
 * Hosts ReplayTimecodeProcessor outside ProcessorHost.
 * Inactive (emits no snapshots) while a tape replay is loaded.
 */
export class ReplayDirectorRuntime {
  private readonly processor: ReplayTimecodeProcessor;
  private subscribers: number;
  private suspended = false;
  private unsubscribeSession?: () => void;
  private unsubscribeTelemetry?: () => void;
  private eventId?: number;
  private driverInfo: Session['DriverInfo'] | undefined;
  private readonly disconnects: (() => void)[] = [];

  constructor(
    private readonly bus: ChannelBus,
    lifecycle: SessionLifecycle,
    private readonly getTapeReplayStatus: () => unknown,
    private readonly scanning: () => boolean = () => false
  ) {
    this.processor = new ReplayTimecodeProcessor();
    this.subscribers = bus.subscriberCount(CHANNEL);

    this.disconnects.push(
      lifecycle.onEnter(() => this.resetPlayback()),
      lifecycle.onDisconnect(() => this.resetSource()),
      bus.onSubscriberCountChanged((channel, count) => {
        if (channel !== CHANNEL) return;
        const gained = count > 0 && this.subscribers === 0;
        this.subscribers = count;
        if (!count && !this.processor.getCue()) this.processor.reset();
        if (gained) this.bus.publish(CHANNEL, this.processor.snapshot());
      })
    );

    this.wireSource();
    this.disconnects.push(onBridgeChanged(() => this.wireSource()));
  }

  private resetPlayback(): void {
    this.processor.reset();
    if (this.subscribers) this.bus.publish(CHANNEL, this.processor.snapshot());
  }

  private resetSource(): void {
    this.eventId = undefined;
    this.driverInfo = undefined;
    this.resetPlayback();
  }

  private wireSource(): void {
    this.unsubscribeSession?.();
    this.unsubscribeTelemetry?.();
    this.resetSource();
    const bridge = getCurrentBridge();
    this.unsubscribeSession = bridge?.onSessionData((session) => {
      const id = session.WeekendInfo?.SubSessionID;
      if (id != null) {
        if (this.eventId !== undefined && id !== this.eventId)
          this.resetPlayback();
        this.eventId = id;
      }
      this.driverInfo = session.DriverInfo;
    });
    this.unsubscribeTelemetry = bridge?.onTelemetry((telemetry: Telemetry) => {
      if (this.scanning()) {
        if (!this.suspended) this.resetPlayback();
        this.suspended = true;
        return;
      }
      this.suspended = false;
      if ((!this.subscribers && !this.processor.getCue()) || this.isInactive())
        return;
      const changed = this.processor.onFrame(telemetry);
      if (changed && this.subscribers)
        this.bus.publish(CHANNEL, this.processor.snapshot());
    });
  }

  private isInactive(): boolean {
    return this.scanning() || this.getTapeReplayStatus() !== null;
  }

  cut(): void {
    if (this.isInactive()) return;
    this.processor.cut();
    this.bus.publish(CHANNEL, this.processor.snapshot());
  }

  async backToProgram(cutId = this.processor.getCue()?.id): Promise<void> {
    if (this.isInactive() || this.processor.getCue()?.id !== cutId) return;
    const target = this.processor.programTarget();
    const bridge = getCurrentBridge();
    if (!bridge || !target) return;

    bridge.changeReplaySpeed(1, false);
    bridge.triggerReplaySessionSearch(
      target.sessionNum,
      Math.round(target.sessionTime * 1000)
    );
    this.processor.requestReturn({
      sessionNum: target.sessionNum,
      sessionTime: target.sessionTime,
      playSpeed: 1,
      slowMotion: false,
      restoreCamera: false,
    });
  }

  async resumeAtCut(cutId: number): Promise<void> {
    if (this.isInactive()) return;
    const cue = this.processor.getCue();
    const bridge = getCurrentBridge();
    if (!bridge || !cue || cue.id !== cutId) return;
    const driver = this.driverInfo?.Drivers.find(
      (driver) => driver.CarIdx === cue.camCarIdx
    );
    if (!driver?.CarNumber) {
      logger.warn(
        '[ReplayDirector] Cannot restore cutaway camera without a car number'
      );
      return;
    }

    bridge.changeReplaySpeed(cue.playSpeed, cue.slowMotion);
    // Session-time searches can land several frames early in a paused replay.
    if (cue.playSpeed === 0 && cue.frame >= 0) {
      bridge.changeReplayPosition(ReplayPositionCommand.Begin, cue.frame);
    } else {
      bridge.triggerReplaySessionSearch(
        cue.sessionNum,
        Math.round(cue.sessionTime * 1000)
      );
    }
    const applyCamera = () =>
      bridge.changeCameraNumber(
        driver.CarNumber,
        cue.camGroupNum,
        cue.camCameraNum
      );
    this.processor.requestReturn({
      sessionNum: cue.sessionNum,
      sessionTime: cue.sessionTime,
      playSpeed: cue.playSpeed,
      slowMotion: cue.slowMotion,
      restoreCamera: true,
      applyCamera,
    });
  }

  async stayHere(cutId: number): Promise<void> {
    if (this.isInactive() || this.processor.getCue()?.id !== cutId) return;
    if (this.processor.stayHere())
      this.bus.publish(CHANNEL, this.processor.snapshot());
  }

  dispose(): void {
    this.unsubscribeSession?.();
    this.unsubscribeTelemetry?.();
    this.disconnects.forEach((d) => d());
    this.disconnects.length = 0;
  }
}
