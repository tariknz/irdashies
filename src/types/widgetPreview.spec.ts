import { describe, expect, it } from 'vitest';
import { isWidgetPreviewDemo, widgetPreviewDemoFor } from './widgetPreview';

describe('widgetPreviewDemoFor', () => {
  it('selects the specialised demos for lap trace and driver rows', () => {
    expect(widgetPreviewDemoFor('standings')).toBe('tyres');
    expect(widgetPreviewDemoFor('relative')).toBe('tyres');
    expect(widgetPreviewDemoFor('laptrace')).toBe('steadyPlayer');
    expect(widgetPreviewDemoFor('input')).toBe('full');
    expect(widgetPreviewDemoFor(undefined)).toBe('full');
  });
});

describe('isWidgetPreviewDemo', () => {
  it('accepts the known demos only', () => {
    expect(isWidgetPreviewDemo('full')).toBe(true);
    expect(isWidgetPreviewDemo('steadyPlayer')).toBe(true);
    expect(isWidgetPreviewDemo('tyres')).toBe(true);
    expect(isWidgetPreviewDemo('fast')).toBe(false);
    expect(isWidgetPreviewDemo(undefined)).toBe(false);
  });
});
