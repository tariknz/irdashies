import React from 'react';
import {
  render,
  renderHook,
  screen,
  act,
  waitFor,
} from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DashboardProvider, useDashboard } from './DashboardContext';
import type {
  DashboardBridge,
  DashboardLayout,
  DashboardProfile,
} from '@irdashies/types';

const mockBridge: DashboardBridge = {
  reloadDashboard: vi.fn(),
  dashboardUpdated: vi.fn(),
  saveDashboard: vi.fn(),
  onEditModeToggled: vi.fn(),
  toggleLockOverlays: vi.fn().mockResolvedValue(true),
  getAppVersion: vi.fn().mockResolvedValue('0.0.7+mock'),
  resetDashboard: vi.fn().mockResolvedValue({}),
  stop: vi.fn(),
  onDemoModeChanged: vi.fn(),
  toggleDemoMode: vi.fn(),
  getCurrentDashboard: vi.fn().mockResolvedValue({}),
  saveGarageCoverImage: vi.fn(),
  getGarageCoverImageAsDataUrl: vi.fn(),
  savePlayerIconImage: vi.fn(),
  getPlayerIconImageAsDataUrl: vi.fn(),
  getAnalyticsOptOut: vi.fn().mockResolvedValue(false),
  setAnalyticsOptOut: vi.fn(),
  listProfiles: vi.fn().mockResolvedValue([]),
  createProfile: vi.fn(),
  cloneProfile: vi.fn(),
  deleteProfile: vi.fn(),
  renameProfile: vi.fn(),
  switchProfile: vi.fn(),
  getCurrentProfile: vi.fn().mockResolvedValue(null),
  updateProfileTheme: vi.fn(),
  getDashboardForProfile: vi.fn(),
  exportDashboardToFile: vi.fn().mockResolvedValue(false),
  importDashboardFromFile: vi.fn().mockResolvedValue(null),
  setAutoStart: vi.fn(),
  openLogFolder: vi.fn(),
  exportLogFile: vi.fn().mockResolvedValue(false),
};

const TestComponent: React.FC = () => {
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  return (
    <div>
      <div data-testid="current-dashboard">
        {currentDashboard ? JSON.stringify(currentDashboard) : 'No Dashboard'}
      </div>
      <button
        onClick={() =>
          onDashboardUpdated &&
          onDashboardUpdated({
            widgets: [
              {
                id: 'test',
                enabled: true,
                layout: { x: 0, y: 0, width: 1, height: 1 },
              },
            ],
          })
        }
      >
        Update Dashboard
      </button>
    </div>
  );
};

describe('DashboardContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockBridge.dashboardUpdated = vi.fn();
    mockBridge.listProfiles = vi.fn().mockResolvedValue([]);
    mockBridge.getCurrentProfile = vi.fn().mockResolvedValue(null);
    mockBridge.onDemoModeChanged = vi.fn();
    mockBridge.getIsDemoMode = undefined;
  });

  it('keeps the latest profile when an earlier refresh resolves last', async () => {
    mockBridge.getDashboardForProfile = vi
      .fn()
      .mockResolvedValue({ widgets: [] });
    let release!: (profiles: DashboardProfile[]) => void;
    const newest = { id: 'b', name: 'Latest', createdAt: '', lastModified: '' };
    mockBridge.listProfiles = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<DashboardProfile[]>((resolve) => {
            release = resolve;
          })
      )
      .mockResolvedValue([newest]);
    const { result } = renderHook(useDashboard, {
      wrapper: ({ children }) => (
        <DashboardProvider bridge={mockBridge} profileId="b">
          {children}
        </DashboardProvider>
      ),
    });
    await act(() => result.current.refreshProfiles());
    await act(async () => release([{ ...newest, name: 'Old' }]));
    expect(result.current.currentProfile?.name).toBe('Latest');
    expect(result.current.profiles).toEqual([newest]);
  });

  it('provides the current dashboard', async () => {
    act(() => {
      render(
        <DashboardProvider bridge={mockBridge}>
          <TestComponent />
        </DashboardProvider>
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-dashboard').textContent).toBe(
        'No Dashboard'
      );
    });
  });

  it('updates the dashboard', async () => {
    act(() => {
      render(
        <DashboardProvider bridge={mockBridge}>
          <TestComponent />
        </DashboardProvider>
      );
    });

    await act(async () => {
      screen.getByText('Update Dashboard').click();
    });

    await waitFor(() => {
      expect(mockBridge.saveDashboard).toHaveBeenCalledWith(
        {
          widgets: [
            {
              id: 'test',
              enabled: true,
              layout: { x: 0, y: 0, width: 1, height: 1 },
            },
          ],
        },
        { profileId: undefined, saveId: expect.any(String) }
      );
    });
  });

  it('composes dashboard updates before React renders again', async () => {
    function ApplyEdits() {
      const { onDashboardUpdated } = useDashboard();
      return (
        <button
          onClick={() => {
            onDashboardUpdated?.((dashboard) => ({
              ...dashboard,
              generalSettings: { ...dashboard.generalSettings, fontSize: 'lg' },
            }));
            onDashboardUpdated?.((dashboard) => ({
              ...dashboard,
              generalSettings: {
                ...dashboard.generalSettings,
                fontWeight: 'bold',
              },
            }));
          }}
        >
          Apply edits
        </button>
      );
    }
    vi.mocked(mockBridge.dashboardUpdated).mockImplementation((callback) => {
      callback({ widgets: [] }, 'race');
      return undefined;
    });
    render(
      <DashboardProvider bridge={mockBridge}>
        <ApplyEdits />
      </DashboardProvider>
    );
    await act(async () =>
      screen.getByRole('button', { name: 'Apply edits' }).click()
    );
    expect(mockBridge.saveDashboard).toHaveBeenLastCalledWith(
      { widgets: [], generalSettings: { fontSize: 'lg', fontWeight: 'bold' } },
      { profileId: 'race', saveId: expect.any(String) }
    );
  });

  it.each(['local', 'broadcast'])(
    'keeps a newer %s edit when a delayed reset completes',
    async (source) => {
      let receive!: Parameters<DashboardBridge['dashboardUpdated']>[0];
      vi.mocked(mockBridge.dashboardUpdated).mockImplementation((callback) => {
        receive = callback;
      });
      let release!: () => void;
      vi.mocked(mockBridge.resetDashboard).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ widgets: [] });
          })
      );
      const { result } = renderHook(useDashboard, {
        wrapper: ({ children }) => (
          <DashboardProvider bridge={mockBridge}>{children}</DashboardProvider>
        ),
      });
      await act(async () => receive({ widgets: [] }, 'race'));
      const reset = result.current.resetDashboard(true);
      const edited = {
        widgets: [],
        generalSettings: { fontWeight: 'bold' as const },
      };
      await act(async () => {
        if (source === 'local') result.current.onDashboardUpdated?.(edited);
        else receive(edited, 'race');
      });
      await act(async () => {
        release();
        await reset;
      });
      expect(result.current.currentDashboard).toEqual(edited);
      act(() =>
        result.current.onDashboardUpdated?.((layout) => ({
          ...layout,
          widgets: [],
        }))
      );
      expect(mockBridge.saveDashboard).toHaveBeenLastCalledWith(
        edited,
        expect.anything()
      );
    }
  );

  it('keeps newer edits when an earlier save is broadcast back', async () => {
    let receive!: Parameters<DashboardBridge['dashboardUpdated']>[0];
    vi.mocked(mockBridge.dashboardUpdated).mockImplementation((callback) => {
      receive = callback;
      return undefined;
    });
    const { result } = renderHook(useDashboard, {
      wrapper: ({ children }) => (
        <DashboardProvider bridge={mockBridge}>{children}</DashboardProvider>
      ),
    });
    await act(async () => receive({ widgets: [] }, 'race'));

    act(() => {
      result.current.onDashboardUpdated?.((dashboard) => ({
        ...dashboard,
        generalSettings: { ...dashboard.generalSettings, fontSize: 'lg' },
      }));
      result.current.onDashboardUpdated?.((dashboard) => ({
        ...dashboard,
        generalSettings: { ...dashboard.generalSettings, fontWeight: 'bold' },
      }));
    });

    const [firstDashboard, firstOptions] = vi.mocked(mockBridge.saveDashboard)
      .mock.calls[0];
    await act(async () =>
      receive(firstDashboard, 'race', firstOptions?.saveId)
    );
    expect(result.current.currentDashboard?.generalSettings?.fontWeight).toBe(
      'bold'
    );

    act(() =>
      result.current.onDashboardUpdated?.((dashboard) => ({
        ...dashboard,
        generalSettings: {
          ...dashboard.generalSettings,
          colorPalette: 'black',
        },
      }))
    );
    expect(mockBridge.saveDashboard).toHaveBeenLastCalledWith(
      {
        widgets: [],
        generalSettings: {
          fontSize: 'lg',
          fontWeight: 'bold',
          colorPalette: 'black',
        },
      },
      { profileId: 'race', saveId: expect.any(String) }
    );
    const [lastDashboard, lastOptions] = vi.mocked(mockBridge.saveDashboard)
      .mock.calls[2];
    await act(async () =>
      receive(
        {
          ...lastDashboard,
          generalSettings: {
            ...lastDashboard.generalSettings,
            startMinimized: true,
          },
        },
        'race',
        lastOptions?.saveId
      )
    );
    expect(
      result.current.currentDashboard?.generalSettings?.startMinimized
    ).toBe(true);
  });

  it('applies a deferred edit to the latest snapshot of the original profile', async () => {
    let receive!: Parameters<DashboardBridge['dashboardUpdated']>[0];
    vi.mocked(mockBridge.dashboardUpdated).mockImplementation((callback) => {
      receive = callback;
      return undefined;
    });
    let finishEdit!: () => void;
    let finishImport!: () => void;
    function DeferredEdit() {
      const { onDashboardUpdated } = useDashboard();
      return (
        <button
          onClick={() => {
            finishEdit = () =>
              onDashboardUpdated?.((dashboard) => ({
                ...dashboard,
                generalSettings: {
                  ...dashboard.generalSettings,
                  fontSize: 'lg',
                },
              }));
            finishImport = () =>
              onDashboardUpdated?.({ widgets: [] }, { forceReload: true });
          }}
        >
          Start edit
        </button>
      );
    }
    render(
      <DashboardProvider bridge={mockBridge}>
        <DeferredEdit />
      </DashboardProvider>
    );
    const beginEdit = () =>
      screen.getByRole('button', { name: 'Start edit' }).click();
    await act(async () => receive({ widgets: [] }, 'race'));
    act(beginEdit);
    await act(async () =>
      receive({ widgets: [], generalSettings: { fontWeight: 'bold' } }, 'race')
    );
    act(finishEdit);
    expect(mockBridge.saveDashboard).toHaveBeenCalledExactlyOnceWith(
      { widgets: [], generalSettings: { fontSize: 'lg', fontWeight: 'bold' } },
      { profileId: 'race', saveId: expect.any(String) }
    );

    act(beginEdit);
    await act(async () => receive({ widgets: [] }, 'practice'));
    act(finishEdit);
    act(finishImport);
    expect(mockBridge.saveDashboard).toHaveBeenCalledTimes(1);
  });

  it('reloads the dashboard on mount', async () => {
    act(() => {
      render(
        <DashboardProvider bridge={mockBridge}>
          <TestComponent />
        </DashboardProvider>
      );
    });

    await waitFor(() => {
      expect(mockBridge.reloadDashboard).toHaveBeenCalled();
    });
  });

  it('sets the dashboard when updated', async () => {
    const mockDashboard: DashboardLayout = {
      widgets: [
        {
          id: 'test',
          enabled: true,
          layout: { x: 0, y: 0, width: 1, height: 1 },
        },
      ],
    };
    mockBridge.dashboardUpdated = (callback) => {
      callback(mockDashboard, '123');
      return undefined;
    };

    act(() => {
      render(
        <DashboardProvider bridge={mockBridge}>
          <TestComponent />
        </DashboardProvider>
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-dashboard').textContent).toBe(
        JSON.stringify(mockDashboard)
      );
    });
  });

  describe('demo mode', () => {
    const DemoModeProbe = () => {
      const { isDemoMode } = useDashboard();
      return <div data-testid="demo-mode">{String(isDemoMode)}</div>;
    };

    it('picks up demo mode switched on before the window opened', async () => {
      mockBridge.getIsDemoMode = vi.fn().mockResolvedValue(true);

      render(
        <DashboardProvider bridge={mockBridge}>
          <DemoModeProbe />
        </DashboardProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId('demo-mode').textContent).toBe('true');
      });
    });

    it('lets a change event beat a stale answer', async () => {
      let answer: (value: boolean) => void = () => undefined;
      mockBridge.getIsDemoMode = vi.fn(
        () => new Promise<boolean>((resolve) => (answer = resolve))
      );
      let announce: (value: boolean) => void = () => undefined;
      mockBridge.onDemoModeChanged = vi.fn((callback) => {
        announce = callback;
        return undefined;
      });

      render(
        <DashboardProvider bridge={mockBridge}>
          <DemoModeProbe />
        </DashboardProvider>
      );

      act(() => announce(false));
      await act(async () => answer(true));

      expect(screen.getByTestId('demo-mode').textContent).toBe('false');
    });
  });

  it('releases its own subscriptions while another bridge consumer keeps receiving updates', async () => {
    const listeners = new Set<
      Parameters<DashboardBridge['dashboardUpdated']>[0]
    >();
    mockBridge.dashboardUpdated = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const ownerStop = mockBridge.stop;
    mockBridge.stop = () => listeners.clear();
    const receive = vi.fn();
    const unsubscribe = mockBridge.dashboardUpdated(receive);
    try {
      const { unmount } = render(
        <DashboardProvider bridge={mockBridge}>
          <TestComponent />
        </DashboardProvider>
      );
      expect(listeners.size).toBe(2);
      unmount();
      expect(listeners.size).toBe(1);
      listeners.forEach((listener) => listener({ widgets: [] }, 'shared'));
      expect(receive).toHaveBeenCalledExactlyOnceWith(
        { widgets: [] },
        'shared'
      );
    } finally {
      unsubscribe?.();
      mockBridge.stop = ownerStop;
    }
  });

  describe('Browser view with profileId', () => {
    it.each(['resolve', 'reject'] as const)(
      'keeps a newer push when an initial request settles with %s',
      async (outcome) => {
        const pending = Promise.withResolvers<DashboardLayout | null>();
        mockBridge.getDashboardForProfile = vi.fn(() => pending.promise);
        const { result } = renderHook(useDashboard, {
          wrapper: ({ children }) => (
            <DashboardProvider bridge={mockBridge} profileId="pinned">
              {children}
            </DashboardProvider>
          ),
        });
        const receive = vi.mocked(mockBridge.dashboardUpdated).mock.calls[0][0];
        const newest = {
          widgets: [],
          generalSettings: { startMinimized: true },
        };
        act(() => receive(newest, 'pinned'));
        await act(async () => {
          if (outcome === 'resolve') pending.resolve({ widgets: [] });
          else pending.reject(new Error('outdated request'));
        });
        expect(result.current.currentDashboard).toBe(newest);
        expect(mockBridge.reloadDashboard).not.toHaveBeenCalled();
      }
    );

    it.each(['resolve', 'reject'] as const)(
      'ignores an old profile request that settles with %s after changing profiles',
      async (outcome) => {
        const pending = Promise.withResolvers<DashboardLayout | null>();
        const newest = {
          widgets: [],
          generalSettings: { startMinimized: true },
        };
        mockBridge.getDashboardForProfile = vi.fn((id) =>
          id === 'old' ? pending.promise : Promise.resolve(newest)
        );
        const view = (id: string) => (
          <DashboardProvider bridge={mockBridge} profileId={id}>
            <TestComponent />
          </DashboardProvider>
        );
        const { rerender } = render(view('old'));
        rerender(view('new'));
        await waitFor(() =>
          expect(screen.getByTestId('current-dashboard')).toHaveTextContent(
            JSON.stringify(newest)
          )
        );
        await act(async () => {
          if (outcome === 'resolve') pending.resolve({ widgets: [] });
          else pending.reject(new Error('old profile'));
        });
        expect(screen.getByTestId('current-dashboard')).toHaveTextContent(
          JSON.stringify(newest)
        );
        expect(mockBridge.reloadDashboard).not.toHaveBeenCalled();
      }
    );

    it('loads profile synchronously when profileId is provided', async () => {
      const profileId = 'test-profile-id';
      const testProfile = {
        id: profileId,
        name: 'Test Profile',
        createdAt: new Date().toISOString(),
        lastModified: new Date().toISOString(),
      };
      mockBridge.listProfiles = vi.fn().mockResolvedValue([testProfile]);
      mockBridge.getDashboardForProfile = vi.fn().mockResolvedValue({
        widgets: [
          {
            id: 'test',
            enabled: true,
            layout: { x: 0, y: 0, width: 1, height: 1 },
          },
        ],
      });

      const TestComponentWithProfile: React.FC = () => {
        const { currentProfile } = useDashboard();
        return (
          <div data-testid="current-profile">
            {currentProfile?.id || 'No Profile'}
          </div>
        );
      };

      act(() => {
        render(
          <DashboardProvider bridge={mockBridge} profileId={profileId}>
            <TestComponentWithProfile />
          </DashboardProvider>
        );
      });

      await waitFor(() => {
        expect(screen.getByTestId('current-profile').textContent).toBe(
          profileId
        );
      });
    });

    it('creates minimal profile object when profileId is not in active list', async () => {
      const profileId = 'inactive-profile-id';
      mockBridge.listProfiles = vi.fn().mockResolvedValue([]); // Profile not in active list
      mockBridge.getDashboardForProfile = vi.fn().mockResolvedValue({
        widgets: [
          {
            id: 'test',
            enabled: true,
            layout: { x: 0, y: 0, width: 1, height: 1 },
          },
        ],
      });

      const TestComponentWithProfile: React.FC = () => {
        const { currentProfile } = useDashboard();
        return (
          <div data-testid="current-profile">
            {currentProfile?.id || 'No Profile'}
          </div>
        );
      };

      act(() => {
        render(
          <DashboardProvider bridge={mockBridge} profileId={profileId}>
            <TestComponentWithProfile />
          </DashboardProvider>
        );
      });

      await waitFor(() => {
        expect(screen.getByTestId('current-profile').textContent).toBe(
          profileId
        );
      });
    });

    it('saves dashboard with correct profileId for non-active profile', async () => {
      const profileId = 'inactive-profile-id';
      mockBridge.listProfiles = vi.fn().mockResolvedValue([]); // Profile not in active list
      mockBridge.getDashboardForProfile = vi.fn().mockResolvedValue({
        widgets: [
          {
            id: 'test',
            enabled: true,
            layout: { x: 0, y: 0, width: 1, height: 1 },
          },
        ],
      });

      act(() => {
        render(
          <DashboardProvider bridge={mockBridge} profileId={profileId}>
            <TestComponent />
          </DashboardProvider>
        );
      });

      await waitFor(() =>
        expect(screen.getByTestId('current-dashboard')).toHaveTextContent(
          '"widgets"'
        )
      );
      act(() => screen.getByText('Update Dashboard').click());
      expect(mockBridge.saveDashboard).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ widgets: expect.any(Array) }),
        { profileId, saveId: expect.any(String) }
      );
    });
  });
});
