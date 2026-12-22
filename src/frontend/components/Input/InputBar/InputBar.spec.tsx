import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { barSizing, InputBar } from './InputBar';

const settings = {
  includeBrake: true,
  includeThrottle: true,
  includeClutch: true,
  includeAbs: true,
};

describe('InputBar', () => {
  it('renders the correct number of bars', () => {
    const { container } = render(
      <InputBar brake={0.5} throttle={0.7} clutch={0.8} settings={settings} />
    );
    expect(
      container.querySelectorAll('[data-testid^="input-bar-fill-"]')
    ).toHaveLength(3);
  });

  it('renders text with correct values', () => {
    const { getByTestId } = render(
      <InputBar brake={0.5} throttle={0.7} clutch={0.8} settings={settings} />
    );
    expect(getByTestId('input-bar-clutch')).toHaveTextContent('80');
    expect(getByTestId('input-bar-brake')).toHaveTextContent('50');
    expect(getByTestId('input-bar-throttle')).toHaveTextContent('70');
  });

  it('renders the throttle and brake bars when includeThrottle and includeBrake are true', () => {
    const { container } = render(
      <InputBar
        brake={0.5}
        throttle={0.7}
        clutch={0.8}
        settings={{
          includeBrake: true,
          includeThrottle: true,
          includeClutch: false,
          includeAbs: false,
        }}
      />
    );
    expect(
      container.querySelector('[data-testid="input-bar-brake"]')
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-testid="input-bar-throttle"]')
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-testid="input-bar-clutch"]')
    ).not.toBeInTheDocument();
  });

  it('keeps the original shape by default', () => {
    const { getByTestId } = render(
      <InputBar brake={0.5} throttle={0.7} clutch={0.8} settings={settings} />
    );
    expect(getByTestId('input-bar-brake').style.aspectRatio).toBe('1 / 4');
    expect(getByTestId('input-bar-fill-brake').style.width).toBe('100%');
  });

  it('narrows the fill inside an unchanged slot, so labels keep their room', () => {
    const { getByTestId } = render(
      <InputBar
        brake={0.5}
        throttle={0.7}
        clutch={0.8}
        settings={{ ...settings, width: 50 }}
      />
    );
    expect(getByTestId('input-bar-brake').style.aspectRatio).toBe('1 / 4');
    expect(getByTestId('input-bar-fill-brake').style.width).toBe('50%');
  });

  it('widens the slot for a wider bar', () => {
    const { getByTestId } = render(
      <InputBar
        brake={0.5}
        throttle={0.7}
        clutch={0.8}
        settings={{ ...settings, width: 200 }}
      />
    );
    expect(getByTestId('input-bar-brake').style.aspectRatio).toBe('2 / 4');
    expect(getByTestId('input-bar-fill-brake').style.width).toBe('100%');
  });
});

describe('barSizing', () => {
  it('defaults the Input widget to the original 100% width', () => {
    expect(getWidgetDefaultConfig('input').bar.width).toBe(100);
  });

  it('clamps to 50-300% and falls back to 100% for bad values', () => {
    expect(barSizing(10)).toEqual({ aspectRatio: '1 / 4', fillWidth: '50%' });
    expect(barSizing(999)).toEqual({ aspectRatio: '3 / 4', fillWidth: '100%' });
    expect(barSizing(NaN)).toEqual(barSizing(100));
    expect(barSizing(undefined)).toEqual({
      aspectRatio: '1 / 4',
      fillWidth: '100%',
    });
  });
});
