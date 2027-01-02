import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDashboard } from '@irdashies/context';
import {
  RATING_COLUMN_IDS,
  deepMergeConfig,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import {
  StandingsInteractionProvider,
  type StandingsInteraction,
} from '@irdashies/domain';
import { DriverInfoRow } from './DriverInfoRow';

vi.mock('@irdashies/context', () => ({
  useChannelSelector: vi.fn(),
  useDashboard: vi.fn(() => ({ currentDashboard: undefined })),
}));

const rowRenders = vi.hoisted(() => ({ count: 0 }));

// A row reads the language once per render, and its cells never do.
vi.mock('@irdashies/i18n', async (importOriginal) => {
  const i18n = await importOriginal<typeof import('@irdashies/i18n')>();
  const useT = (...args: Parameters<typeof i18n.useT>) => {
    rowRenders.count += 1;
    return i18n.useT(...args);
  };
  return { ...i18n, useT };
});

const baseProps = {
  hasDriverRatings: true,
  isAI: false,
  carIdx: 3,
  classColor: 0xff0000,
  name: 'A Driver',
  isPlayer: false,
  hasFastestTime: false,
  isMultiClass: false,
  license: 'A 4.99',
  rating: 4999,
  iratingChangeValue: 12,
  config: {
    badge: { enabled: true },
    iratingChange: { enabled: true },
  },
} as unknown as Parameters<typeof DriverInfoRow>[0];

const renderRow = (extra: Partial<Record<string, unknown>> = {}) =>
  render(
    <table>
      <tbody>
        <DriverInfoRow {...baseProps} {...extra} />
      </tbody>
    </table>
  );

const cellIds = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('td[data-column]')).map((td) =>
    td.getAttribute('data-column')
  );

describe('DriverInfoRow and an LMU rating', () => {
  const row = (lmuRating: Record<string, unknown> | undefined) => (
    <table>
      <tbody>
        <DriverInfoRow {...baseProps} lmuRating={lmuRating} />
      </tbody>
    </table>
  );

  it('redraws for a changed rating, not for an equal one in a new object', () => {
    const rating = { countryCode: 'FR', badge: 'sr-clean' };
    const view = render(row(rating));
    rowRenders.count = 0;

    // Every session LMU sends is copied between processes.
    view.rerender(row({ ...rating }));
    expect(rowRenders.count).toBe(0);

    view.rerender(row({ ...rating, badge: 'sr-saint' }));
    expect(rowRenders.count).toBe(1);

    view.rerender(row(undefined));
    expect(rowRenders.count).toBe(2);
  });
});

describe('DriverInfoRow timing updates', () => {
  const defaults = getWidgetDefaultConfig('standings');
  const config = {
    ...defaults,
    gap: { ...defaults.gap, enabled: true, reference: 'player' as const },
    interval: { ...defaults.interval, enabled: true, decimalPlaces: 2 },
  };
  const row = (props: Partial<typeof baseProps>) => (
    <table>
      <tbody>
        <DriverInfoRow {...baseProps} onTrack config={config} {...props} />
      </tbody>
    </table>
  );
  const times = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-column="delta"]'), (cell) =>
      cell.textContent?.trim()
    );

  it('skips row work for hidden delta and unchanged timing text', () => {
    const initial = {
      gap: { value: 1.21, laps: 0 },
      interval: 3.421,
      delta: 5,
    };
    const { container, rerender } = render(row(initial));
    expect(times(container)).toEqual(['+1.2', '3.42']);
    // The row reads the dashboard once per render.
    vi.mocked(useDashboard).mockClear();
    const update = {
      gap: { value: 1.24, laps: 0 },
      interval: 3.424,
      delta: 6,
    };
    rerender(row(update));
    expect(useDashboard).not.toHaveBeenCalled();
    rerender(row({ ...update, interval: 3.426 }));
    expect(times(container)).toEqual(['+1.2', '3.43']);
    rerender(row({ ...update, interval: 3.426, onPitRoad: true }));
    expect(container.querySelector('tr')?.className).toContain('text-white/60');
  });

  it('updates signed zero, minute boundaries, laps and missing values', () => {
    const view = (value: number | undefined, laps = 0) =>
      row({ gap: { value, laps }, interval: 1 });
    const { container, rerender } = render(view(0));
    expect(times(container)[0]).toBe('0.0');
    rerender(view(0.01));
    expect(times(container)[0]).toBe('+0.0');
    rerender(view(59.99));
    expect(times(container)[0]).toBe('+60.0');
    rerender(view(60));
    expect(times(container)[0]).toBe('+1:00');
    rerender(view(undefined, -1));
    expect(times(container)[0]).toBe('-1L');
    rerender(view(undefined));
    expect(times(container)[0]).toBe('-');
  });

  it('keeps updating the delta column on Relative rows', () => {
    const relative = getWidgetDefaultConfig('relative');
    const view = (delta: number) => row({ config: relative, delta });
    const { container, rerender } = render(view(1));
    expect(times(container)).toEqual(['1.00']);
    rerender(view(2));
    expect(times(container)).toEqual(['2.00']);
  });

  it('uses the latest sample when precision or leader labels change', () => {
    const props = { position: 1, gap: { value: 1.21, laps: 0 } };
    const { container, rerender } = render(row(props));
    expect(times(container)).toEqual(['+1.2', 'int']);
    const latest = { ...props, gap: { value: 1.24, laps: 0 } };
    rerender(row(latest));
    const precise = {
      ...config,
      gap: { ...config.gap, decimalPlaces: 2 },
    };
    rerender(row({ ...latest, config: precise }));
    expect(times(container)).toEqual(['+1.24', 'int']);
    rerender(
      row({ ...latest, config: precise, hideLeaderGapIntervalLabels: true })
    );
    expect(times(container)).toEqual(['+1.24', '-']);
  });
});

describe('DriverInfoRow hiddenColumns', () => {
  it('renders the rating columns when nothing is hidden', () => {
    const { container } = renderRow();
    expect(cellIds(container)).toEqual(
      expect.arrayContaining([...RATING_COLUMN_IDS])
    );
  });

  it('drops a hidden column entirely rather than emptying its cell', () => {
    // The badge has no header label, so it is an identity column merged into
    // the class header bar. An empty <td> left behind would shift every cell
    // after it out of alignment -- the column has to go, not its contents.
    const { container } = renderRow({
      hiddenColumns: new Set<string>(RATING_COLUMN_IDS),
    });
    const ids = cellIds(container);
    for (const id of RATING_COLUMN_IDS) {
      expect(ids).not.toContain(id);
    }
  });

  it('hides a column that displayOrder names explicitly', () => {
    // The filter has to run ahead of the ordering logic, or an explicit
    // displayOrder would reinstate the column it was meant to remove.
    const { container } = renderRow({
      displayOrder: ['position', 'badge', 'driverName'],
      hiddenColumns: new Set<string>(['badge']),
    });
    expect(cellIds(container)).not.toContain('badge');
  });

  it('leaves other columns untouched', () => {
    const { container } = renderRow({
      hiddenColumns: new Set<string>(['badge']),
    });
    const ids = cellIds(container);
    expect(ids).toContain('iratingChange');
    expect(ids.length).toBeGreaterThan(1);
  });
});

describe('DriverInfoRow badge contents', () => {
  it('still shows the AI badge for a rated sim with no rating', () => {
    // Hiding is a per-sim decision; within a rating sim the existing
    // behaviour for an unrated driver is unchanged.
    renderRow({ license: '', rating: 0 });
    expect(screen.getByText('AI')).toBeTruthy();
  });

  it('names an AI entry on a sim without ratings', () => {
    // The row's half of the contract for the other half of the decision.
    renderRow({ license: '', rating: 0, hasDriverRatings: false, isAI: true });
    expect(screen.getByText('AI')).toBeTruthy();
  });

  it('draws no badge at all for a sim without ratings', () => {
    // The row's half of the contract, which nothing else covers: BadgeCell
    // has its own specs for the decision, but only this proves the answer
    // reaches it. Dropping the prop here is invisible to every other spec --
    // and an unpassed parameter is exactly how the LMU grid came to be
    // labelled "AI" in the first place.
    const { container } = renderRow({
      license: '',
      rating: 0,
      hasDriverRatings: false,
      isAI: false,
    });

    expect(screen.queryByText('AI')).toBeNull();
    const badge = container.querySelector('td[data-column="badge"]');
    expect(badge).toBeTruthy();
    expect(badge?.childElementCount).toBe(0);
  });
});

describe('DriverInfoRow', () => {
  it.each(['driverName', 'teamName'])(
    'renders when persisted %s settings are null',
    (key) => {
      const defaults = getWidgetDefaultConfig('standings');
      const config = deepMergeConfig(
        { ...defaults },
        {
          driverName: { subtext: 'none' },
          [key]: null,
        }
      ) as unknown as typeof defaults;
      const { container } = render(
        <table>
          <tbody>
            <DriverInfoRow
              hasDriverRatings
              isAI={false}
              carIdx={0}
              classColor={0}
              name="Alice Smith"
              teamName="Apex Racing"
              isPlayer={false}
              hasFastestTime={false}
              isMultiClass={false}
              dnf={false}
              repair={false}
              penalty={false}
              slowdown={false}
              displayOrder={['driverName', 'teamName']}
              config={config}
            />
          </tbody>
        </table>
      );

      expect(
        container.querySelector('[data-column="driverName"]')?.textContent
      ).toContain('Alice Smith');
      expect(container.querySelector('.text-slate-400')).toBeNull();
    }
  );
});

describe('DriverInfoRow interaction', () => {
  const renderWith = (interaction: StandingsInteraction) =>
    render(
      <StandingsInteractionProvider value={interaction}>
        <table>
          <tbody>
            <DriverInfoRow {...baseProps} />
          </tbody>
        </table>
      </StandingsInteractionProvider>
    );

  it('is a plain row when nothing provides an interaction', () => {
    renderRow();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('selects its car when clicked or activated from the keyboard', () => {
    const onSelectCar = vi.fn();
    renderWith({ onSelectCar });

    const row = screen.getByRole('button');
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: 'Enter' });

    expect(onSelectCar).toHaveBeenCalledTimes(2);
    expect(onSelectCar).toHaveBeenCalledWith(3);
  });

  it('marks the highlighted car and dims the others', () => {
    const { container, unmount } = renderWith({ highlightedCarIdx: 3 });
    const highlighted = container.querySelector('tr');
    expect(highlighted?.className).toContain('outline');
    expect(highlighted?.className).not.toContain('opacity-40');
    unmount();

    const other = renderWith({ highlightedCarIdx: 9 }).container;
    expect(other.querySelector('tr')?.className).toContain('opacity-40');
    expect(other.querySelector('tr')?.className).not.toContain('outline');
  });

  it('scrolls the highlighted row into view', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderWith({ highlightedCarIdx: 3 });
    expect(scrollIntoView).toHaveBeenCalled();
  });
});

describe('DriverInfoRow and an LMU retirement', () => {
  const cell = (container: HTMLElement, column: string) =>
    container.querySelector(`td[data-column="${column}"]`)?.textContent ?? '';

  it('writes a DQ in the name cell without the pit column repeating it', () => {
    // LMU's DQ also raises the Disqualify flag that `dnf` reads.
    const { container } = renderRow({ dnf: true, finishState: 'DQ' });
    expect(cell(container, 'driverName')).toContain('DQ');
    expect(cell(container, 'pitStatus')).not.toContain('DNF');
  });

  it('keeps the pit column DNF when the name cell shows no badges', () => {
    // Otherwise the DQ would be shown nowhere at all.
    const { container } = renderRow({
      dnf: true,
      finishState: 'DQ',
      config: {
        ...baseProps.config,
        driverName: { enabled: true, showStatusBadges: false },
      },
    });
    expect(cell(container, 'driverName')).not.toContain('DQ');
    expect(cell(container, 'pitStatus')).toContain('DNF');
  });

  it('shows a retirement in the pit column when the name cell cannot', () => {
    // LMU raises no Disqualify for a retirement, so `dnf` is false: the
    // finish status is the only thing that says it.
    const hidden = { dnf: false, finishState: 'DNF' as const };
    const noBadges = renderRow({
      ...hidden,
      config: {
        ...baseProps.config,
        driverName: { enabled: true, showStatusBadges: false },
      },
    }).container;
    expect(cell(noBadges, 'driverName')).not.toContain('DNF');
    expect(cell(noBadges, 'pitStatus')).toContain('DNF');

    const nameHidden = renderRow({
      ...hidden,
      config: {
        ...baseProps.config,
        driverName: { enabled: false, showStatusBadges: true },
      },
    }).container;
    expect(cell(nameHidden, 'pitStatus')).toContain('DNF');

    // And once only while the name cell writes it out.
    const shown = renderRow(hidden).container;
    expect(cell(shown, 'driverName')).toContain('DNF');
    expect(cell(shown, 'pitStatus')).not.toContain('DNF');
  });

  it('keeps the pit column DNF for a flag with no finish status, as iRacing has', () => {
    const { container } = renderRow({ dnf: true });
    expect(cell(container, 'pitStatus')).toContain('DNF');
  });
});
