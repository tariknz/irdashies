import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { InputBar } from './InputBar';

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
});
