import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { DriverStatusBadges } from './DriverStatusBadges';
import { windowLanguage } from '../../../../../i18n/windowLanguage';

const t = windowLanguage.getSnapshot().translator('widgets/standings');

describe('DriverStatusBadges', () => {
  it('renders nothing when no status flags are set', () => {
    const { container } = render(<DriverStatusBadges t={t} />);

    expect(container.innerHTML).toBe('');
  });

  it('renders DNF when dnf is true', () => {
    const { container } = render(<DriverStatusBadges t={t} dnf />);

    expect(container.textContent).toContain('DNF');
  });

  it('renders TOW when tow is true', () => {
    const { container } = render(<DriverStatusBadges t={t} tow />);

    expect(container.textContent).toContain('TOW');
  });

  it('renders PIT when pit is true', () => {
    const { container } = render(<DriverStatusBadges t={t} pit />);

    expect(container.textContent).toContain('PIT');
  });

  it('renders REQ when a pit is requested and the car is still out', () => {
    const { container } = render(<DriverStatusBadges t={t} pitRequested />);

    expect(container.textContent).toContain('REQ');
  });

  it('hides REQ once the car is already in the pits', () => {
    const { container } = render(<DriverStatusBadges t={t} pit pitRequested />);

    expect(container.textContent).toContain('PIT');
    expect(container.textContent).not.toContain('REQ');
  });

  it('renders OUT when out is true', () => {
    const { container } = render(<DriverStatusBadges t={t} out />);

    expect(container.textContent).toContain('OUT');
  });

  it('renders last pit lap when lastPit is true', () => {
    const { container } = render(
      <DriverStatusBadges t={t} lastPit lastPitLap={2} />
    );

    expect(container.textContent).toContain('L 2');
  });

  it('renders pit time when showPitTime is enabled', () => {
    const { container } = render(
      <DriverStatusBadges
        t={t}
        lastPit
        lastPitLap={4}
        pitStopDuration={12}
        showPitTime
      />
    );

    expect(container.textContent).toContain('12');
  });

  it('renders pit time when showPitTime is enabled, pit longer than a minute', () => {
    const { container } = render(
      <DriverStatusBadges
        t={t}
        lastPit
        lastPitLap={4}
        pitStopDuration={75}
        showPitTime
      />
    );

    expect(container.textContent).toContain('1:15');
  });

  it('renders repair, penalty, and slowdown badges', () => {
    const { container } = render(
      <DriverStatusBadges t={t} repair penalty slowdown />
    );

    expect(container.querySelectorAll('span.border-gray-500')).toHaveLength(3);
  });

  describe('lapsSinceLastPit with pitExitAfterSF', () => {
    it('shows L2 on 2nd lap out when pitExitAfterSF is true (not L3)', () => {
      // pitted lap 5, now lap 7 — without fix this would show L3
      const { container } = render(
        <DriverStatusBadges
          t={t}
          lastPit
          lastPitLap={5}
          lap={7}
          pitLapDisplayMode="lapsSinceLastPit"
          pitExitAfterSF={true}
        />
      );

      expect(container.textContent).toContain('L 2');
      expect(container.textContent).not.toContain('L 3');
    });

    it('shows L3 on 3rd lap out when pitExitAfterSF is true', () => {
      const { container } = render(
        <DriverStatusBadges
          t={t}
          lastPit
          lastPitLap={5}
          lap={8}
          pitLapDisplayMode="lapsSinceLastPit"
          pitExitAfterSF={true}
        />
      );

      expect(container.textContent).toContain('L 3');
    });

    it('uses normal lapsSinceLastPit formula when pitExitAfterSF is false', () => {
      // pitted lap 5, now lap 7 — normal track shows L3
      const { container } = render(
        <DriverStatusBadges
          t={t}
          lastPit
          lastPitLap={5}
          lap={7}
          pitLapDisplayMode="lapsSinceLastPit"
          pitExitAfterSF={false}
        />
      );

      expect(container.textContent).toContain('L 3');
    });
  });
});

describe('DriverStatusBadges penalty kind', () => {
  const badges = (props: Omit<Parameters<typeof DriverStatusBadges>[0], 't'>) =>
    render(<DriverStatusBadges t={t} {...props} />).container;

  it('shows DT for a drive-through and SG for a stop-go', () => {
    expect(badges({ penaltyKind: 'DT' }).textContent).toContain('DT');
    expect(badges({ penaltyKind: 'SG' }).textContent).toContain('SG');
  });

  it('draws it as white on red', () => {
    const span = badges({ penaltyKind: 'DT' }).querySelector(
      'span'
    ) as HTMLElement;
    expect(span.className).toContain('text-white');
    expect(span.className).toContain('bg-[#FF0000]');
    expect(span.getAttribute('style')).toBeNull();
  });

  it('shows up on its own, without another status to carry it', () => {
    // hasStatus gates the whole block, so a penalty alone has to open it.
    expect(badges({ penaltyKind: 'SG' }).firstChild).not.toBeNull();
  });

  it('renders nothing without a penalty or another status', () => {
    expect(badges({}).firstChild).toBeNull();
  });

  it('leaves the existing penalty flag alone', () => {
    // iRacing's black-flag badge is a separate thing and still renders.
    const both = badges({ penaltyKind: 'DT', penalty: true });
    expect(both.textContent).toContain('DT');
    expect(both.querySelectorAll('span').length).toBeGreaterThan(1);
  });

  it('shows a time penalty as its magnitude', () => {
    // A time penalty is not served -- the seconds go onto the car's race
    // time -- so how much is the only thing worth the badge's width.
    expect(
      badges({ penaltyKind: 'TIME', penaltySeconds: 10 }).textContent
    ).toContain('+10');
  });

  it('names a time penalty whose magnitude has not arrived', () => {
    expect(badges({ penaltyKind: 'TIME' }).textContent).toContain('TIME');
  });

  it('ignores the seconds for the kinds that are served on track', () => {
    expect(
      badges({ penaltyKind: 'SG', penaltySeconds: 30 }).textContent
    ).toContain('SG');
    expect(
      badges({ penaltyKind: 'SG', penaltySeconds: 30 }).textContent
    ).not.toContain('+30');
  });

  it('draws a time penalty in the same white on red', () => {
    const span = badges({
      penaltyKind: 'TIME',
      penaltySeconds: 10,
    }).querySelector('span') as HTMLElement;
    expect(span.className).toContain('text-white');
    expect(span.className).toContain('bg-[#FF0000]');
  });

  describe("LMU's finish status", () => {
    it('draws a checkered flag for a finished car', () => {
      const { getByTestId, getByLabelText } = render(
        <DriverStatusBadges t={t} finishState="FINISHED" />
      );

      expect(getByTestId('finish-flag')).toBeTruthy();
      expect(getByLabelText('Finished')).toBeTruthy();
    });

    it('writes DNF and DQ out, in the penalty badge style', () => {
      for (const state of ['DNF', 'DQ'] as const) {
        const { container, unmount } = render(
          <DriverStatusBadges t={t} finishState={state} />
        );
        const badge = container.querySelector('span');
        expect(badge?.textContent).toBe(state);
        // The same exact red as the DT / SG badge.
        expect(badge?.className).toContain('bg-[#FF0000]');
        unmount();
      }
    });

    it('replaces the penalty badge for a car that is out', () => {
      const dq = render(
        <DriverStatusBadges t={t} finishState="DQ" penaltyKind="DT" />
      );
      expect(dq.container.textContent).toBe('DQ');
      expect(
        dq.container.querySelector('[data-testid="finish-flag"]')
      ).toBeNull();
    });

    it('draws the checkered flag beside a penalty still carried', () => {
      const { container } = render(
        <DriverStatusBadges t={t} finishState="FINISHED" penaltyKind="SG" />
      );
      const row = container.firstElementChild;
      const flag = container.querySelector('[data-testid="finish-flag"]');
      expect(flag).not.toBeNull();
      expect(container.textContent).toBe('SG');
      // First in a reversed row, so rightmost: the penalty badge keeps the
      // place it had before the car finished.
      expect(row?.firstElementChild?.contains(flag)).toBe(true);
      expect(row?.children[1]?.textContent).toBe('SG');
    });

    it('leaves the penalty badge alone for a car still running', () => {
      const { container } = render(
        <DriverStatusBadges t={t} penaltyKind="SG" />
      );
      expect(container.textContent).toBe('SG');
    });
  });
});
