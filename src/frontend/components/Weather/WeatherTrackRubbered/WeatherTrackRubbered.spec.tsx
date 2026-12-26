import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WeatherTrackRubbered } from './WeatherTrackRubbered';

describe('WeatherTrackRubbered', () => {
  it.each([
    ['moderately high usage', 'moderately high usage'],
    // A state the app has no words for is shown as the simulator sends it.
    ['Brand: new state', 'Brand: new state'],
    [undefined, 'N/A'],
  ])('shows %s as %s', (state, shown) => {
    render(<WeatherTrackRubbered trackRubbered={state} />);
    expect(screen.getByText(shown)).toHaveAttribute('title', shown);
  });
});
