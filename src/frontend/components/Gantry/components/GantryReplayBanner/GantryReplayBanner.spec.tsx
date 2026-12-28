import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ChannelName,
  ChannelPayloads,
  ReplayContextSnapshot,
  Session,
} from '@irdashies/types';
import { trackStateStorySnapshot } from '../../../../../../.storybook/trackStateSnapshot';
import {
  INITIAL_REPLAY_CONTEXT,
  useReplayContextStore,
  useSessionStore,
} from '@irdashies/context';
import { GantryReplayBanner, GantryReplayNotice } from './GantryReplayBanner';
import { useReplayRebuildStore } from '@irdashies/context';

const replay = (
  provenance: ReplayContextSnapshot['provenance'],
  version: number,
  mode: ReplayContextSnapshot['mode'] = 'replayFile'
) =>
  act(() =>
    useReplayContextStore.getState().setSnapshot({
      ...INITIAL_REPLAY_CONTEXT,
      mode,
      provenance,
      subSessionId: '81269102',
      version,
    })
  );

beforeEach(() => {
  window.channelBridge = {
    subscribe: <K extends ChannelName>(
      channel: K,
      callback: (payload: ChannelPayloads[K]) => void
    ) => {
      if (channel === 'track-state.snapshot') {
        callback(trackStateStorySnapshot as unknown as ChannelPayloads[K]);
      }
      return () => undefined;
    },
  };
});

afterEach(() => {
  Reflect.deleteProperty(window, 'channelBridge');
  useSessionStore.getState().resetSession();
});

describe('GantryReplayBanner', () => {
  afterEach(() => {
    window.replayRebuildBridge = undefined;
    useReplayRebuildStore.getState().setSnapshot({
      status: { kind: 'idle' },
      version: 0,
    });
  });

  it.each([
    ['archived', 'showing events recorded on this PC'],
    ['localNotArchived', "irDashies wasn't recording"],
    ['foreign', 'recorded on another computer'],
  ] as const)('shows the %s message', (provenance, text) => {
    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance={provenance}
        onDismiss={vi.fn()}
      />
    );

    expect(screen.getByRole('status').textContent).toContain(text);
  });

  it.each(['lmu', null] as const)(
    'keeps the replay notice without rebuild controls on %s',
    (simulator) => {
      render(
        <GantryReplayBanner
          simulator={simulator}
          provenance="foreign"
          onDismiss={vi.fn()}
        />
      );
      expect(screen.getByRole('status').textContent).toContain(
        'another computer'
      );
      expect(
        screen.queryByRole('button', { name: 'Rebuild event log' })
      ).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Dismiss replay message' })
      ).toBeTruthy();
    }
  );

  it('calls onDismiss from the close button', () => {
    const onDismiss = vi.fn();
    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="foreign"
        onDismiss={onDismiss}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Dismiss replay message' })
    );

    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('offers Finish scan while scoring is being scanned', () => {
    const finishScan = vi.fn().mockResolvedValue(undefined);
    window.replayRebuildBridge = {
      selectCapture: vi.fn(),
      getStops: vi.fn(),
      start: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      finishScan,
    };
    useReplayRebuildStore.getState().setSnapshot({
      status: {
        kind: 'sweeping',
        sessionNum: 0,
        sessionIndex: 0,
        totalSessions: 1,
        canFinishScan: true,
        lapsFound: 3,
      },
      version: 1,
    });

    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="foreign"
        onDismiss={vi.fn()}
      />
    );
    expect(screen.getByRole('status').textContent).toContain(
      'Incidents appear below as they are found.'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Finish scan' }));
    expect(finishScan).toHaveBeenCalledOnce();
  });

  it.each([
    ['archived', 'Rebuild event log'],
    ['reconstructed', 'Rebuild event log'],
    ['foreign', 'Rebuild event log'],
  ] as const)(
    'lets users cancel %s scans before any data changes',
    (provenance, name) => {
      const start = vi.fn();
      window.replayRebuildBridge = {
        selectCapture: vi.fn(),
        getStops: vi.fn(),
        start,
        resume: vi.fn(),
        cancel: vi.fn(),
        finishScan: vi.fn(),
      };
      render(
        <GantryReplayBanner
          simulator="iracing"
          provenance={provenance}
          onDismiss={vi.fn()}
        />
      );
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getByText(/keeps the original recording/i)).toBeTruthy();
      expect(start).not.toHaveBeenCalled();
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      expect(document.activeElement).toBe(cancel);
      fireEvent.click(cancel);
      expect(screen.queryByText(/keeps the original recording/i)).toBeNull();
      expect(start).not.toHaveBeenCalled();
    }
  );

  it('blocks a second start before the scan status arrives', async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    window.replayRebuildBridge = {
      selectCapture: vi.fn(),
      getStops: vi.fn(),
      start,
      resume: vi.fn(),
      cancel: vi.fn(),
      finishScan: vi.fn(),
    };
    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="foreign"
        onDismiss={vi.fn()}
      />
    );
    const button = screen.getByRole('button', { name: 'Rebuild event log' });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));
    await Promise.resolve();
    fireEvent.click(button);
    expect(start).toHaveBeenCalledOnce();
  });

  it('shows rejected starts and keeps the action available', async () => {
    window.replayRebuildBridge = {
      selectCapture: vi.fn(),
      getStops: vi.fn(),
      start: vi.fn().mockRejectedValue(new Error('invalid ID')),
      resume: vi.fn(),
      cancel: vi.fn(),
      finishScan: vi.fn(),
    };
    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="foreign"
        onDismiss={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild event log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));
    expect(await screen.findByText(/Couldn’t update/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Rebuild event log' })
    ).toBeTruthy();
  });

  it('keeps paused controls visible and retries a failed save', () => {
    const resume = vi.fn().mockResolvedValue(undefined);
    window.replayRebuildBridge = {
      selectCapture: vi.fn(),
      getStops: vi.fn(),
      start: vi.fn(),
      resume,
      cancel: vi.fn(),
      finishScan: vi.fn(),
    };
    useReplayRebuildStore.getState().setSnapshot({
      status: {
        kind: 'interrupted',
        sessionIndex: 0,
        totalSessions: 1,
        retry: 'finish',
      },
      version: 1,
    });
    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="foreign"
        onDismiss={vi.fn()}
      />
    );
    expect(
      screen.queryByRole('button', { name: 'Dismiss replay message' })
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }));
    expect(resume).toHaveBeenCalledOnce();
  });

  it('offers another scan after a completed reconstruction', () => {
    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="reconstructed"
        onDismiss={vi.fn()}
      />
    );
    expect(
      screen.getByRole('button', { name: 'Rebuild event log' })
    ).toBeTruthy();
  });

  it('allows an archived event log to be rebuilt', () => {
    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="archived"
        onDismiss={vi.fn()}
      />
    );
    expect(
      screen.getByRole('button', { name: 'Rebuild event log' })
    ).toBeTruthy();
  });

  it('scans practice, qualifying, and race from the session list', () => {
    const start = vi.fn().mockResolvedValue(undefined);
    window.replayRebuildBridge = {
      selectCapture: vi.fn(),
      getStops: vi.fn(),
      start,
      resume: vi.fn(),
      cancel: vi.fn(),
      finishScan: vi.fn(),
    };
    act(() =>
      useSessionStore.getState().setSession({
        SessionInfo: {
          Sessions: [
            { SessionNum: 2, SessionType: 'Race' },
            { SessionNum: 0, SessionType: 'Practice' },
            { SessionNum: 1, SessionType: 'Qualify' },
          ],
        },
      } as Session)
    );

    render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="foreign"
        onDismiss={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild event log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));

    expect(start).toHaveBeenCalledExactlyOnceWith([0, 1, 2]);
  });
});

describe('GantryReplayNotice', () => {
  beforeEach(() => {
    useReplayContextStore.getState().reset();
  });

  it('shows nothing live, while spectating, or before provenance resolves', () => {
    render(<GantryReplayNotice />);
    expect(screen.queryByRole('status')).toBeNull();

    replay('none', 1, 'spectating');
    expect(screen.queryByRole('status')).toBeNull();

    replay('none', 2);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('stays dismissed until the next replay loads', () => {
    render(<GantryReplayNotice />);
    replay('foreign', 1);
    expect(screen.getByRole('status')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: 'Dismiss replay message' })
    );
    expect(screen.queryByRole('status')).toBeNull();

    // Disconnect, then another replay.
    replay('none', 2, 'live');
    replay('archived', 3);
    expect(screen.getByRole('status').textContent).toContain(
      'recorded on this PC'
    );
  });
});

it('keeps both sources accessible and sends the version of the visible event', async () => {
  const selectCapture = vi.fn().mockResolvedValue(undefined);
  window.replayRebuildBridge = {
    selectCapture,
    getStops: vi.fn(),
    start: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    finishScan: vi.fn(),
  };
  useReplayContextStore.getState().setSnapshot({
    ...INITIAL_REPLAY_CONTEXT,
    mode: 'replayFile',
    provenance: 'archived',
    version: 73,
    hasBothCaptures: true,
  });
  try {
    const { unmount } = render(
      <GantryReplayBanner
        simulator="iracing"
        provenance="archived"
        onDismiss={vi.fn()}
      />
    );
    expect(
      screen
        .getByRole('button', { name: 'Original' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      screen.queryByRole('button', { name: 'Dismiss replay message' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rebuilt' }));
    expect(selectCapture).toHaveBeenCalledWith(73, true);
    unmount();
  } finally {
    window.replayRebuildBridge = undefined;
    useReplayContextStore.getState().reset();
  }
});
