import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActiveSimulator,
  CameraGroup,
  CameraStateSnapshot,
  DashboardLayout,
  GantryCameraSelectorConfig,
} from '@irdashies/types';
import { GantryCameraSelector } from './GantryCameraSelector';
import { GantryCameraLayout } from './GantryCameraLayout';

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    groups: undefined as CameraGroup[] | undefined,
    camera: undefined as CameraStateSnapshot | undefined,
    simulator: 'iracing' as ActiveSimulator | null,
    dashboard: undefined as DashboardLayout | undefined,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => listeners.forEach((listener) => listener()),
  };
});

vi.mock('@irdashies/context', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useSessionCameraGroups: () =>
      useSyncExternalStore(state.subscribe, () => state.groups),
    useActiveSimulator: () =>
      useSyncExternalStore(state.subscribe, () => state.simulator),
    // Mirrors the real selector contract: undefined until a snapshot arrives.
    useCameraStateSelector: <T,>(
      selector: (snapshot: CameraStateSnapshot) => T
    ) =>
      useSyncExternalStore(state.subscribe, () =>
        state.camera === undefined ? undefined : selector(state.camera)
      ),
    cameraStateSelectors: {
      groupNum: (snapshot: CameraStateSnapshot) => snapshot.groupNum,
    },
    useDashboard: () => ({
      currentDashboard: useSyncExternalStore(
        state.subscribe,
        () => state.dashboard
      ),
    }),
  };
});

vi.mock('@irdashies/domain', async () => ({
  useSwitchCamera: (
    await vi.importActual<
      typeof import('../../../../domain/raceControl/useSwitchCamera')
    >('../../../../domain/raceControl/useSwitchCamera')
  ).useSwitchCamera,
}));

const group = (GroupNum: number, GroupName: string): CameraGroup => ({
  GroupNum,
  GroupName,
  Cameras: [],
});

// Session order, with a user-defined group after the built-in ones.
const sessionGroups = [
  group(11, 'TV1'),
  group(3, 'Roll Bar'),
  group(21, 'Far Chase'),
  group(23, 'My Custom Cam'),
];

const camera = (groupNum: number | null): CameraStateSnapshot => ({
  carIdx: 4,
  groupNum,
  cameraNum: 1,
  version: 1,
});

const dashboardWith = (cameraSelector?: GantryCameraSelectorConfig) =>
  ({
    widgets: [
      {
        id: 'gantry',
        enabled: true,
        layout: { x: 0, y: 0, width: 1280, height: 720 },
        config: cameraSelector ? { cameraSelector } : {},
      },
    ],
  }) as unknown as DashboardLayout;

const update = (change: () => void) =>
  act(() => {
    change();
    state.notify();
  });

const buttonNames = () =>
  within(screen.getByRole('complementary', { name: 'Cameras' }))
    .getAllByRole('button')
    .map((button) => button.textContent);

const renderLayout = () =>
  render(
    <GantryCameraLayout>
      <div data-testid="view">View</div>
    </GantryCameraLayout>
  );

describe('GantryCameraSelector', () => {
  it('lists every group in session order, including custom ones', () => {
    render(
      <GantryCameraSelector
        groups={sessionGroups}
        activeGroupNum={null}
        side="right"
        onSelect={vi.fn()}
      />
    );

    expect(buttonNames()).toEqual([
      'TV1',
      'Roll Bar',
      'Far Chase',
      'My Custom Cam',
    ]);
  });

  it('marks only the active group as pressed', () => {
    render(
      <GantryCameraSelector
        groups={sessionGroups}
        activeGroupNum={21}
        side="right"
        onSelect={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Far Chase' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(
      screen
        .getAllByRole('button', { pressed: false })
        .map((b) => b.textContent)
    ).toEqual(['TV1', 'Roll Bar', 'My Custom Cam']);
  });

  it('reports the group number of the clicked button', () => {
    const onSelect = vi.fn();
    render(
      <GantryCameraSelector
        groups={sessionGroups}
        activeGroupNum={11}
        side="left"
        onSelect={onSelect}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'My Custom Cam' }));

    expect(onSelect).toHaveBeenCalledWith(23);
  });
});

describe('GantryCameraLayout', () => {
  const switchCamera = vi.fn();

  beforeEach(() => {
    state.groups = sessionGroups;
    state.camera = camera(11);
    state.simulator = 'iracing';
    state.dashboard = dashboardWith();
    switchCamera.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(window, 'raceControlBridge', {
      configurable: true,
      value: { switchCamera },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'raceControlBridge');
  });

  const column = () => screen.queryByRole('complementary', { name: 'Cameras' });

  it("shows the session's groups beside the view", () => {
    renderLayout();

    expect(buttonNames()).toEqual([
      'TV1',
      'Roll Bar',
      'Far Chase',
      'My Custom Cam',
    ]);
    expect(screen.getByTestId('view')).toBeInTheDocument();
  });

  it('switches the sim to the clicked group', () => {
    renderLayout();

    fireEvent.click(screen.getByRole('button', { name: 'My Custom Cam' }));

    expect(switchCamera).toHaveBeenCalledWith(23);
  });

  it('follows the camera the sim reports', () => {
    renderLayout();
    expect(screen.getByRole('button', { name: 'TV1' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    update(() => {
      state.camera = camera(3);
    });

    expect(screen.getByRole('button', { name: 'Roll Bar' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'TV1' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('highlights nothing before the sim reports a camera', () => {
    state.camera = undefined;
    renderLayout();

    expect(screen.queryAllByRole('button', { pressed: true })).toEqual([]);
  });

  it('replaces the list when a new session brings other groups', () => {
    renderLayout();

    update(() => {
      state.groups = [group(5, 'Cockpit'), group(9, 'Pit Lane')];
    });

    expect(buttonNames()).toEqual(['Cockpit', 'Pit Lane']);
  });

  it('is hidden when turned off', () => {
    state.dashboard = dashboardWith({ enabled: false, side: 'right' });
    renderLayout();

    expect(column()).toBeNull();
    expect(screen.getByTestId('view')).toBeInTheDocument();
  });

  it('is hidden before the session lists any cameras', () => {
    state.groups = undefined;
    renderLayout();
    expect(column()).toBeNull();

    update(() => {
      state.groups = [];
    });
    expect(column()).toBeNull();
  });

  it('is hidden in Le Mans Ultimate, which cannot switch cameras', () => {
    state.simulator = 'lmu';
    renderLayout();

    expect(column()).toBeNull();
  });

  it('sits on the right of the view by default', () => {
    renderLayout();

    const view = screen.getByTestId('view');
    expect(
      view.compareDocumentPosition(column() as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('moves to the left of the view when configured', () => {
    state.dashboard = dashboardWith({ enabled: true, side: 'left' });
    renderLayout();

    const view = screen.getByTestId('view');
    expect(
      view.compareDocumentPosition(column() as HTMLElement) &
        Node.DOCUMENT_POSITION_PRECEDING
    ).toBeTruthy();
  });

  it('keeps the view mounted when the side changes', () => {
    renderLayout();
    const view = screen.getByTestId('view');

    update(() => {
      state.dashboard = dashboardWith({ enabled: true, side: 'left' });
    });

    expect(screen.getByTestId('view')).toBe(view);
  });
});
