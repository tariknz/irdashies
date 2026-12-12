import { describe, expect, it } from 'vitest';
import { isWidgetPreviewDemo, widgetPreviewDemoFor } from './widgetPreview';

describe('widgetPreviewDemoFor', () => {
  it('previews the lap trace with a steady player, and every other widget with the full demo', () => {
    expect(widgetPreviewDemoFor('laptrace')).toBe('steadyPlayer');
    expect(widgetPreviewDemoFor('input')).toBe('full');
    expect(widgetPreviewDemoFor(undefined)).toBe('full');
  });
});

describe('isWidgetPreviewDemo', () => {
  it('accepts the known demos only', () => {
    expect(isWidgetPreviewDemo('full')).toBe(true);
    expect(isWidgetPreviewDemo('steadyPlayer')).toBe(true);
    expect(isWidgetPreviewDemo('fast')).toBe(false);
    expect(isWidgetPreviewDemo(undefined)).toBe(false);
  });
});
