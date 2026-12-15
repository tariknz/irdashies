import { describe, expect, it } from 'vitest';
import type { LapTraceRecord } from '@irdashies/types';
import { createPreviewStorage } from './previewStorage';

describe('createPreviewStorage', () => {
  it('forgets a saved optimal lap when its reset is requested', async () => {
    const { lapTrace } = createPreviewStorage();
    const record = { lapTimeSec: 90 } as LapTraceRecord;
    await lapTrace.saveLapTrace(7, 'car', 'optimal', record);
    const heard: unknown[] = [];
    lapTrace.onClearOptimalLap?.((key) => heard.push(key));

    expect(
      await lapTrace.requestClearOptimalLap?.({ trackId: 7, carPath: 'car' })
    ).toBe(true);

    expect(await lapTrace.getLapTrace(7, 'car', 'optimal')).toBeNull();
    expect(heard).toEqual([{ trackId: 7, carPath: 'car' }]);
  });
});
