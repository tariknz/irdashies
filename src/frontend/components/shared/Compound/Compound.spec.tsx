import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useSessionStore } from '@irdashies/context';
import {
  getWidgetDefaultConfig,
  deepMergeConfig,
  type TyreHistoryUpdate,
  type Session,
} from '@irdashies/types';
import { LanguageProvider, useT } from '@irdashies/i18n';
import { windowLanguage } from '../../../i18n/windowLanguage';
import { Compound } from './Compound';
import {
  CompoundCell,
  TyreDisplay,
} from '../../Standings/components/DriverInfoRow/cells/CompoundCell';

const TIRES = [
  { TireIndex: 0, TireCompoundType: 'Hard' },
  { TireIndex: 1, TireCompoundType: 'Medium' },
  { TireIndex: 2, TireCompoundType: 'Soft' },
  { TireIndex: 3, TireCompoundType: 'Wet' },
];

/** The glyph is an svg; the split view is a grid of spans. */
const shape = (container: HTMLElement) => ({
  glyphs: container.querySelectorAll('svg').length,
  dots: container.querySelectorAll('span > span').length,
});

/** Every colour the rendered markup paints, in document order. */
const colors = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('[stroke], [style*="background"]')].flatMap(
    (node) => {
      const stroke = node.getAttribute('stroke');
      const background = (node as HTMLElement).style?.background;
      return background ? [background] : stroke ? [stroke] : [];
    }
  );

describe('Compound', () => {
  afterEach(() => useSessionStore.getState().resetSession());

  it('distinguishes the Academy from the 420R in the same standings table', () => {
    useSessionStore.getState().setSession({
      DriverInfo: {
        DriverTires: [
          { TireIndex: 0, TireCompoundType: 'Hard' },
          { TireIndex: 1, TireCompoundType: 'Wet' },
        ],
      },
    } as Session);

    render(
      <table>
        <tbody>
          <tr>
            <CompoundCell carId={217} tireCompound={0} />
          </tr>
          <tr>
            <CompoundCell carId={218} tireCompound={0} />
          </tr>
          <tr>
            <CompoundCell carId={218} tireCompound={1} />
          </tr>
          <tr>
            <CompoundCell carId={217} tireCompound={-1} />
          </tr>
        </tbody>
      </table>
    );

    expect(screen.getByRole('img', { name: 'All-weather' })).toContainHTML(
      'stroke="#9aafc8"'
    );
    expect(screen.getByRole('img', { name: 'Dry' })).toContainHTML(
      'stroke="#4d4d4d"'
    );
    expect(screen.getByRole('img', { name: 'Wet' })).toContainHTML(
      'stroke="#078cd1"'
    );
    expect(screen.getAllByRole('img')).toHaveLength(3);
  });

  it.each(['all', 'changes', 'current'] as const)(
    'applies each icon style to the all-weather tyre in %s history',
    (history) => {
      const config = { enabled: true, history };
      const props = { carId: 217, tireCompound: 0 };
      const { rerender } = render(<TyreDisplay {...props} config={config} />);
      const tyre = () => screen.getByRole('img', { name: 'All-weather' });
      expect(tyre().tagName).toBe('svg');
      expect(tyre()).toContainHTML('stroke="#9aafc8"');
      rerender(
        <TyreDisplay {...props} config={{ ...config, iconStyle: 'ring' }} />
      );
      expect(tyre()).toHaveStyle({ borderColor: '#9aafc8' });
      expect(tyre()).toBeEmptyDOMElement();
      rerender(
        <TyreDisplay {...props} config={{ ...config, iconStyle: 'letter' }} />
      );
      expect(tyre()).toHaveTextContent('A');
      expect(tyre()).toHaveStyle({ borderColor: '#9aafc8' });
    }
  );

  it('uses the tighter original icons for stacked history and distinguishes missing counts', () => {
    const config = {
      enabled: true,
      history: 'all',
      showPitCount: true,
    } as const;
    const props = { carId: 218, tireCompound: 1, config };
    const { rerender } = render(<TyreDisplay {...props} />);
    expect(
      screen.getByLabelText('Pit stop count unavailable')
    ).toHaveTextContent('\u2014');
    rerender(
      <TyreDisplay {...props} history={{ count: 1, all: [0], changes: [0] }} />
    );
    const dry = screen.getByRole('img', { name: 'Dry' });
    expect(dry.tagName).toBe('svg');
    expect(dry.parentElement).toHaveClass('-mr-[0.62em]');
    expect(screen.getByLabelText('1 observed pit stops')).toHaveTextContent(
      '1'
    );
  });

  it.each(['relative', 'standings'] as const)(
    'keeps the saved %s toggle and defaults to latest only with Stack and no letters or count',
    (widget) => {
      const config = deepMergeConfig(
        { ...getWidgetDefaultConfig(widget) },
        {
          compound: { enabled: true },
        }
      );
      expect(config.compound).toEqual({
        enabled: true,
        displayMode: 'stack',
        history: 'current',
        iconStyle: 'original',
        showPitCount: false,
      });
      for (const history of ['changes', 'all']) {
        const saved = deepMergeConfig(
          { ...getWidgetDefaultConfig(widget) },
          { compound: { history } }
        );
        expect(saved.compound).toMatchObject({ history });
      }
    }
  );

  it('shares one history subscription across cars and releases it in current-only mode', () => {
    const unsubscribe = vi.fn();
    let publish: (snapshot: TyreHistoryUpdate) => void;
    const subscribe = vi.fn((_channel: string, callback: typeof publish) => {
      publish = callback;
      return unsubscribe;
    });
    vi.stubGlobal('channelBridge', { subscribe });
    try {
      const rows = (current: boolean) => (
        <table>
          <tbody>
            {[1, 2].map((carIdx) => (
              <tr key={carIdx}>
                <CompoundCell
                  carIdx={carIdx}
                  carId={218}
                  tireCompound={1}
                  config={{
                    enabled: true,
                    history: current ? 'current' : 'changes',
                    showPitCount: !current,
                  }}
                />
              </tr>
            ))}
          </tbody>
        </table>
      );
      const { rerender } = render(rows(false));
      expect(subscribe).toHaveBeenCalledOnce();
      expect(subscribe.mock.calls[0][0]).toBe('tyre-history.snapshot');
      act(() =>
        publish({
          cars: { 2: { count: 1, all: [0], changes: [0] } },
          countsAvailable: false,
        })
      );
      expect(
        screen.getAllByRole('img').map((img) => img.getAttribute('aria-label'))
      ).toEqual(['Wet', 'Dry', 'Wet']);
      expect(
        screen.getAllByLabelText('Pit stop count unavailable')
      ).toHaveLength(2);
      rerender(rows(true));
      expect(unsubscribe).toHaveBeenCalledOnce();
      expect(screen.getAllByRole('img')).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['trail', 'stack', 'dots'] as const)(
    'starts with just the latest tyre and can include repeated stops in %s mode',
    (displayMode) => {
      useSessionStore
        .getState()
        .setSession({ DriverInfo: { DriverTires: TIRES } } as Session);
      const history = { count: 5, all: [0, 1, 1, 2], changes: [1, 2] };
      const props = { carId: 1, tireCompound: 0, history };
      const { rerender } = render(
        <TyreDisplay {...props} config={{ enabled: true, displayMode }} />
      );
      const tyres = () =>
        screen.getAllByRole('img').map((img) => img.getAttribute('aria-label'));
      expect(tyres()).toEqual(['Hard']);
      expect(screen.getByRole('img', { name: 'Hard' }).tagName).toBe('svg');
      rerender(
        <TyreDisplay
          {...props}
          config={{
            enabled: true,
            displayMode,
            history: 'all',
            iconStyle: 'ring',
          }}
        />
      );
      expect(tyres()).toEqual(['Medium', 'Medium', 'Soft', 'Hard']);
      expect(screen.getByRole('img', { name: 'Hard' }).tagName).toBe('SPAN');
      expect(screen.getByText('\u2026')).toBeInTheDocument();
      expect(screen.queryByText('5')).toBeNull();
      for (const tyre of screen.getAllByRole('img')) {
        expect(tyre).toBeEmptyDOMElement();
      }
      rerender(
        <TyreDisplay
          {...props}
          config={{
            enabled: true,
            displayMode,
            history: 'all',
            iconStyle: 'letter',
          }}
        />
      );
      expect(screen.getByRole('img', { name: 'Hard' })).toHaveTextContent('H');
      expect(screen.getByRole('img', { name: 'Soft' }).textContent).toBe(
        displayMode === 'trail' ? 'S' : ''
      );
      rerender(
        <TyreDisplay
          {...props}
          config={{
            enabled: true,
            displayMode,
            history: 'changes',
            showPitCount: true,
          }}
        />
      );
      expect(tyres()).toEqual(['Medium', 'Soft', 'Hard']);
      expect(screen.getByText('5')).toBeInTheDocument();
      rerender(
        <TyreDisplay
          {...props}
          config={{
            enabled: true,
            displayMode,
            history: 'current',
            showPitCount: true,
          }}
        />
      );
      expect(tyres()).toEqual(['Hard']);
      expect(screen.getByText('5')).toBeInTheDocument();
    }
  );

  it('draws one glyph when the sim reports a single compound', () => {
    const { container } = render(
      <Compound tireCompound={1} mockTires={TIRES} />
    );
    expect(shape(container)).toEqual({ glyphs: 1, dots: 0 });
  });

  it('draws one glyph when all four wheels agree', () => {
    const { container } = render(
      <Compound
        tireCompound={1}
        wheelCompounds={[1, 1, 1, 1]}
        mockTires={TIRES}
      />
    );
    expect(shape(container)).toEqual({ glyphs: 1, dots: 0 });
  });

  it('draws four dots when the wheels differ', () => {
    // A wet front and a dry rear is a real LMU choice, and the single glyph
    // could only have shown one of them.
    const { container } = render(
      <Compound
        tireCompound={3}
        wheelCompounds={[3, 3, 0, 0]}
        mockTires={TIRES}
      />
    );
    expect(shape(container)).toEqual({ glyphs: 0, dots: 4 });
  });

  it('colours each dot from its own wheel', () => {
    const { container } = render(
      <Compound
        tireCompound={3}
        wheelCompounds={[3, 3, 0, 0]}
        mockTires={TIRES}
      />
    );
    // Wet, wet, hard, hard.
    expect(colors(container)).toEqual([
      'rgb(7, 140, 209)',
      'rgb(7, 140, 209)',
      'rgb(255, 255, 255)',
      'rgb(255, 255, 255)',
    ]);
  });

  it('keeps the colour when a uniform set switches to the glyph', () => {
    // The two views must agree, or a car completing a pit stop appears to
    // change compound as the rendering changes.
    const split = render(
      <Compound
        tireCompound={0}
        wheelCompounds={[2, 2, 0, 0]}
        mockTires={TIRES}
      />
    );
    expect(colors(split.container)[0]).toBe('rgb(212, 0, 0)');

    const single = render(
      <Compound
        tireCompound={0}
        wheelCompounds={[2, 2, 2, 2]}
        mockTires={TIRES}
      />
    );
    // Soft, from the wheels, not Hard from the single-value channel.
    expect(colors(single.container)).toContain('#d40000');
  });

  it('renders nothing when there is no compound at all', () => {
    const { container } = render(
      <Compound tireCompound={-1} mockTires={TIRES} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('greys a wheel with no reading without hiding the others', () => {
    const { container } = render(
      <Compound
        tireCompound={3}
        wheelCompounds={[3, 3, -1, -1]}
        mockTires={TIRES}
      />
    );
    expect(shape(container)).toEqual({ glyphs: 0, dots: 4 });
    expect(colors(container).slice(2)).toEqual([
      'rgb(77, 77, 77)',
      'rgb(77, 77, 77)',
    ]);
  });

  it('matches a name no exact entry covers', () => {
    // LMU words its compounds freely where iRacing uses a closed set.
    const { container } = render(
      <Compound
        tireCompound={0}
        mockTires={[{ TireIndex: 0, TireCompoundType: 'Soft Slick' }]}
      />
    );
    expect(colors(container)).toContain('#d40000');
  });

  it('reads a wet before a hard in a name holding both', () => {
    // "Hard Wet" is a wet; matching "hard" first would paint it as a dry.
    const { container } = render(
      <Compound
        tireCompound={0}
        mockTires={[{ TireIndex: 0, TireCompoundType: 'Hard Wet' }]}
      />
    );
    expect(colors(container)).toContain('#078cd1');
  });

  it('shows an unknown name as grey rather than as nothing', () => {
    const { container } = render(
      <Compound
        tireCompound={0}
        mockTires={[{ TireIndex: 0, TireCompoundType: 'Experimental' }]}
      />
    );
    expect(colors(container)).toContain('#888888');
  });

  it('keeps iRacing’s two-compound Hard-is-Dry labelling', () => {
    const { container } = render(
      <Compound
        tireCompound={0}
        mockTires={[
          { TireIndex: 0, TireCompoundType: 'Hard' },
          { TireIndex: 1, TireCompoundType: 'Wet' },
        ]}
      />
    );
    // Dry's grey, not Hard's white.
    expect(colors(container)).toContain('#4d4d4d');
  });

  it('ignores a wheel array that is not four long', () => {
    const { container } = render(
      <Compound tireCompound={1} wheelCompounds={[3, 3]} mockTires={TIRES} />
    );
    expect(shape(container)).toEqual({ glyphs: 1, dots: 0 });
  });
});

describe('Compound in another overlay language', () => {
  afterEach(async () => {
    await act(() => windowLanguage.setLanguage('en'));
  });

  it('stays English unless the widget drawing it passes its own texts', async () => {
    await act(() => windowLanguage.setLanguage('en-XA'));
    // Index 9 is not in the catalogue, so the marker names a missing tyre.
    const Translated = () => (
      <Compound
        tireCompound={9}
        mockTires={TIRES}
        marker="letter"
        t={useT('widgets/standings')}
      />
    );
    render(
      <LanguageProvider>
        <Compound tireCompound={9} mockTires={TIRES} marker="letter" />
        <Translated />
      </LanguageProvider>
    );
    const [untranslated, translated] = screen.getAllByRole('img');
    expect(untranslated).toHaveAccessibleName('Unknown tyre');
    expect(translated).not.toHaveAccessibleName('Unknown tyre');
    expect(translated.getAttribute('aria-label')).toMatch(/\S/);
  });
});
