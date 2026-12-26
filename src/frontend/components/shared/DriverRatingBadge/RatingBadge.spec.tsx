import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { LanguageProvider, useT } from '@irdashies/i18n';
import { windowLanguage } from '../../../i18n/windowLanguage';
import {
  RatingBadge,
  RatingBadgeView,
  type RatingBadgeProps,
} from './RatingBadge';

const badge = (props: RatingBadgeProps) =>
  render(<RatingBadge {...props} />).container;

describe('RatingBadge', () => {
  it('shows the iRacing badge for a driver with a licence and rating', () => {
    const shown = badge({
      license: 'A 4.00',
      rating: 3500,
      badgeFormat: 'rating-bw-no-license',
    });
    expect(shown.textContent).toBe('3.5k');
  });

  it('shows the LMU badge for a driver with a rank', () => {
    const shown = badge({
      lmuRating: { driverRank: 'Gold', driverTier: 3, safetyRank: 'Silver' },
      lmuFormat: 'chip-both',
      hasDriverRatings: false,
    });
    expect(screen.getByTitle('Driver rating: Gold 3')).toBeInTheDocument();
    expect(screen.getByTitle('Safety rating: Silver')).toBeInTheDocument();
    expect(shown.textContent).toBe('G3S');
  });

  it('shows nothing for an LMU human whose rank has not arrived', () => {
    const shown = badge({
      lmuRating: { countryCode: 'FR' },
      hasDriverRatings: false,
      isAI: false,
    });
    expect(shown).toBeEmptyDOMElement();
  });

  it('names an LMU AI entry as one', () => {
    const shown = badge({
      lmuRating: { countryCode: 'FR' },
      hasDriverRatings: false,
      isAI: true,
    });
    expect(shown.textContent).toBe('AI');
  });
});

describe('RatingBadge in another overlay language', () => {
  afterEach(async () => {
    await act(() => windowLanguage.setLanguage('en'));
  });

  // An LMU AI entry: the badge is the word AI.
  const ai: RatingBadgeProps = {
    lmuRating: { countryCode: 'FR' },
    hasDriverRatings: false,
    isAI: true,
  };

  it('stays English in a widget that is not translated', async () => {
    await act(() => windowLanguage.setLanguage('en-XA'));
    const { container } = render(
      <LanguageProvider>
        <RatingBadge {...ai} />
      </LanguageProvider>
    );
    expect(container.textContent).toBe('AI');
  });

  it('follows the language of a widget that passes its own texts', async () => {
    await act(() => windowLanguage.setLanguage('en-XA'));
    const Translated = () => <RatingBadgeView {...ai} t={useT('common')} />;
    const { container } = render(
      <LanguageProvider>
        <Translated />
      </LanguageProvider>
    );
    expect(container.textContent).not.toBe('AI');
    expect(container.textContent).toMatch(/\S/);
  });
});
