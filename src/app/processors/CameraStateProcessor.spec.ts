import { describe, expect, it } from 'vitest';
import type { Telemetry } from '@irdashies/types';
import { CameraStateProcessor } from './CameraStateProcessor';

const frame = (carIdx: number, groupNum: number, cameraNum: number) =>
  ({
    CamCarIdx: { value: [carIdx] },
    CamGroupNumber: { value: [groupNum] },
    CamCameraNumber: { value: [cameraNum] },
  }) as unknown as Telemetry;

describe('CameraStateProcessor', () => {
  it('starts empty and publishes the first frame', () => {
    const processor = new CameraStateProcessor();
    expect(processor.snapshot()).toEqual({
      carIdx: null,
      groupNum: null,
      cameraNum: null,
      version: 0,
    });

    processor.onFrame(frame(3, 2, 1));
    expect(processor.snapshot()).toEqual({
      carIdx: 3,
      groupNum: 2,
      cameraNum: 1,
      version: 1,
    });
  });

  it('keeps the version on unchanged frames', () => {
    const processor = new CameraStateProcessor();
    processor.onFrame(frame(3, 2, 1));
    const first = processor.snapshot();
    processor.onFrame(frame(3, 2, 1));
    processor.onFrame(frame(3, 2, 1));
    expect(processor.snapshot()).toBe(first);
    expect(processor.snapshot().version).toBe(1);
  });

  it('bumps the version when the group, camera or car changes', () => {
    const processor = new CameraStateProcessor();
    processor.onFrame(frame(3, 2, 1));

    processor.onFrame(frame(3, 5, 1));
    expect(processor.snapshot()).toMatchObject({ groupNum: 5, version: 2 });

    processor.onFrame(frame(3, 5, 4));
    expect(processor.snapshot()).toMatchObject({ cameraNum: 4, version: 3 });

    processor.onFrame(frame(8, 5, 4));
    expect(processor.snapshot()).toEqual({
      carIdx: 8,
      groupNum: 5,
      cameraNum: 4,
      version: 4,
    });
  });

  it('reports null for variables missing from the frame', () => {
    const processor = new CameraStateProcessor();
    processor.onFrame({ CamCarIdx: { value: [3] } } as unknown as Telemetry);
    expect(processor.snapshot()).toEqual({
      carIdx: 3,
      groupNum: null,
      cameraNum: null,
      version: 1,
    });
  });

  it('resets on disconnect and session change but not on enter', () => {
    const processor = new CameraStateProcessor();
    processor.onFrame(frame(3, 2, 1));

    processor.onLifecycle({ type: 'enter', replay: false });
    expect(processor.snapshot()).toMatchObject({ groupNum: 2, version: 1 });

    processor.onLifecycle({ type: 'disconnect' });
    expect(processor.snapshot()).toEqual({
      carIdx: null,
      groupNum: null,
      cameraNum: null,
      version: 2,
    });

    processor.onLifecycle({ type: 'disconnect' });
    expect(processor.snapshot().version).toBe(2);

    processor.onFrame(frame(3, 2, 1));
    processor.onLifecycle({ type: 'sessionNumChange' });
    expect(processor.snapshot()).toMatchObject({
      groupNum: null,
      version: 4,
    });

    processor.onFrame(frame(3, 2, 1));
    expect(processor.snapshot()).toMatchObject({ groupNum: 2, version: 5 });
  });
});
