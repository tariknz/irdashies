import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_CORNER_SPEEDS } from './cornerSpeedTracker';
import { InputCornerSpeedsDisplay } from './InputCornerSpeedsDisplay';

afterEach(cleanup);

const speeds = {
  max: { current: 197 / 3.6, previous: 196 / 3.6 },
  min: { current: 124 / 3.6, previous: 127 / 3.6 },
};

describe('InputCornerSpeedsDisplay', () => {
  it('puts the latest speeds outside and the previous lap inside', () => {
    const { container } = render(
      <InputCornerSpeedsDisplay speeds={speeds} unit="km/h" />
    );
    expect(
      [...container.querySelectorAll('span')].map((s) => s.textContent)
    ).toEqual(['197', '196', '127', '124']);
  });

  it('converts to mph', () => {
    render(<InputCornerSpeedsDisplay speeds={speeds} unit="mph" />);
    expect(screen.getByTestId('max-current').textContent).toBe('122');
  });

  it('shows dashes before there is anything to report', () => {
    render(<InputCornerSpeedsDisplay speeds={NO_CORNER_SPEEDS} unit="km/h" />);
    expect(screen.getAllByText('–')).toHaveLength(4);
  });

  it('colours the latest speeds only when asked', () => {
    const view = render(
      <InputCornerSpeedsDisplay speeds={speeds} unit="km/h" />
    );
    expect(screen.getByTestId('max-current').className).toBe('text-purple-400');
    view.rerender(
      <InputCornerSpeedsDisplay speeds={speeds} unit="km/h" colorComparison />
    );
    expect(screen.getByTestId('max-current').className).toBe('text-green-400');
    expect(screen.getByTestId('min-current').className).toBe('text-red-400');
  });

  it('leaves speeds that display the same uncoloured', () => {
    const same = { current: 50.01, previous: 50 };
    render(
      <InputCornerSpeedsDisplay
        speeds={{ max: same, min: same }}
        unit="km/h"
        colorComparison
      />
    );
    expect(screen.getByTestId('max-current').className).toBe('text-purple-400');
  });
});
