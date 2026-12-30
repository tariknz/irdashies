import React, {
  createContext,
  useContext,
  useState,
  ReactNode,
  useEffect,
} from 'react';
import type {
  DashboardBridge,
  DashboardLayout,
  DashboardProfile,
  GeneralSettingsType,
  SaveDashboardOptions,
  ContainerBoundsInfo,
} from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import { DemoModeContext } from '@irdashies/frontend/widgetDemo/demoable';

type DashboardUpdate =
  DashboardLayout | ((dashboard: DashboardLayout) => DashboardLayout);

interface DashboardState {
  dashboard: DashboardLayout;
  profileId?: string;
}

interface DashboardContextProps {
  editMode: boolean;
  currentDashboard: DashboardLayout | undefined;
  currentProfile: DashboardProfile | null;
  dashboardProfileId?: string;
  profiles: DashboardProfile[];
  onDashboardUpdated?: (
    update: DashboardUpdate,
    options?: SaveDashboardOptions
  ) => void;
  resetDashboard: (resetEverything: boolean) => Promise<DashboardLayout>;
  createProfile: (name: string) => Promise<DashboardProfile>;
  cloneProfile: (profileId: string) => Promise<DashboardProfile>;
  deleteProfile: (profileId: string) => Promise<void>;
  renameProfile: (profileId: string, newName: string) => Promise<void>;
  switchProfile: (profileId: string) => Promise<void>;
  refreshProfiles: () => Promise<void>;
  bridge: DashboardBridge;
  version: string;
  isDemoMode: boolean;
  toggleDemoMode: () => void;
  containerBoundsInfo: ContainerBoundsInfo | null;
}

const DashboardContext = createContext<DashboardContextProps | undefined>(
  undefined
);

export const DashboardProvider: React.FC<{
  bridge: DashboardBridge;
  children: ReactNode;
  profileId?: string;
}> = ({ bridge, children, profileId }) => {
  const [dashboardState, setDashboardState] = useState<DashboardState>();
  const latestDashboard = React.useRef<DashboardState | undefined>(undefined);
  const pendingProfile = React.useRef<string | undefined>(undefined);
  const saveSource = React.useRef<string | undefined>(undefined);
  const saveSequence = React.useRef(0);
  const setDashboard = React.useCallback(
    (dashboard: DashboardLayout, updatedProfileId?: string) => {
      const state = { dashboard, profileId: updatedProfileId };
      latestDashboard.current = state;
      setDashboardState(state);
    },
    []
  );
  const [editMode, setEditMode] = useState(false);
  const [version, setVersion] = useState('');
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [containerBoundsInfo, setContainerBoundsInfo] =
    useState<ContainerBoundsInfo | null>(null);
  const [currentProfile, setCurrentProfile] = useState<DashboardProfile | null>(
    null
  );
  const [profiles, setProfiles] = useState<DashboardProfile[]>([]);

  const profileRequest = React.useRef<symbol>(undefined);
  const loadProfiles = React.useCallback(async () => {
    const request = Symbol();
    profileRequest.current = request;
    const allProfiles = await bridge.listProfiles();
    if (request !== profileRequest.current) return;

    const timestamp = new Date().toISOString();
    const profile = profileId
      ? (allProfiles.find((candidate) => candidate.id === profileId) ?? {
          id: profileId,
          name: profileId,
          createdAt: timestamp,
          lastModified: timestamp,
        })
      : await bridge.getCurrentProfile();

    if (request === profileRequest.current) {
      setProfiles(allProfiles);
      setCurrentProfile(profile);
    }
  }, [bridge, profileId]);

  useEffect(() => {
    let disposed = false;
    const previousDashboard = latestDashboard.current;
    const canApplyInitialDashboard = () =>
      !disposed && latestDashboard.current === previousDashboard;

    const unsubDashboard = bridge.dashboardUpdated(
      (updatedDashboard, updatedProfileId, saveId) => {
        if (disposed) return;
        const source = saveSource.current;
        if (
          source &&
          saveId?.startsWith(source) &&
          (saveId !== `${source}${saveSequence.current}` ||
            (updatedProfileId !== undefined &&
              latestDashboard.current?.profileId !== undefined &&
              updatedProfileId !== latestDashboard.current.profileId))
        ) {
          return;
        }

        if (!profileId || updatedProfileId === profileId) {
          setDashboard(updatedDashboard, updatedProfileId);
        }

        // Refresh profiles to pick up on theme changes etc.
        loadProfiles().catch((err) =>
          logger.error('Failed to refresh profiles on dashboard update:', err)
        );
      }
    );

    if (profileId && bridge.getDashboardForProfile) {
      bridge
        .getDashboardForProfile(profileId)
        .then((dashboard) => {
          if (!canApplyInitialDashboard()) return;
          if (dashboard) {
            setDashboard(dashboard, profileId);
          } else {
            bridge.reloadDashboard();
          }
        })
        .catch((error) => {
          if (!canApplyInitialDashboard()) return;
          logger.error(
            'Error loading dashboard for profile:',
            profileId,
            error
          );
          bridge.reloadDashboard();
        });
    } else {
      // This is the path for the main Electron app, which doesn't have a profileId prop
      bridge.reloadDashboard();
    }

    const unsubEditMode = bridge.onEditModeToggled((editMode) =>
      setEditMode(editMode)
    );
    bridge.getAppVersion?.().then((version) => {
      if (!disposed) setVersion(version);
    });
    // Toggling demo mode can rebuild the overlay windows after the change
    // was announced, so a new window asks for the current state; an event
    // that lands first is newer than the answer and wins.
    let demoModeHeard = false;
    const unsubDemoMode = bridge.onDemoModeChanged?.((demoMode) => {
      demoModeHeard = true;
      setIsDemoMode(demoMode);
    });
    bridge.getIsDemoMode?.().then((demoMode) => {
      if (!disposed && !demoModeHeard) setIsDemoMode(demoMode);
    });
    const unsubContainerBounds = bridge.onContainerBoundsInfo?.((info) => {
      setContainerBoundsInfo(info);
    });

    return () => {
      disposed = true;
      if (unsubDashboard) unsubDashboard();
      if (unsubEditMode) unsubEditMode();
      if (unsubDemoMode) unsubDemoMode();
      if (unsubContainerBounds) unsubContainerBounds();
    };
  }, [bridge, profileId, loadProfiles, setDashboard]);

  useEffect(() => {
    void loadProfiles().catch((error) =>
      logger.error('Failed to load profiles:', error)
    );
    return () => {
      profileRequest.current = undefined;
    };
  }, [loadProfiles]);

  const dashboardProfileId =
    profileId ?? dashboardState?.profileId ?? currentProfile?.id;
  const saveDashboard = React.useCallback(
    (update: DashboardUpdate, options?: SaveDashboardOptions) => {
      const latest = latestDashboard.current;
      const targetProfileId = options?.profileId ?? dashboardProfileId;
      if (
        (pendingProfile.current &&
          pendingProfile.current !== targetProfileId) ||
        (latest?.profileId && latest.profileId !== targetProfileId)
      ) {
        return;
      }
      let dashboard: DashboardLayout;
      if (typeof update === 'function') {
        if (!latest) return;
        dashboard = update(latest.dashboard);
        if (dashboard === latest.dashboard) return;
      } else {
        dashboard = update;
      }
      const source =
        (saveSource.current ??= `${crypto.getRandomValues(new Uint32Array(4)).join('-')}:`);
      const saveId = `${source}${++saveSequence.current}`;
      setDashboard(dashboard, targetProfileId);
      bridge.saveDashboard(dashboard, {
        ...options,
        profileId: targetProfileId,
        saveId,
      });
    },
    [bridge, dashboardProfileId, setDashboard]
  );

  const resetDashboard = async (resetEverything: boolean) => {
    const beforeReset = latestDashboard.current;
    const result = await bridge.resetDashboard(resetEverything);
    // A local edit or broadcast may already have superseded the response.
    if (latestDashboard.current !== beforeReset) {
      return latestDashboard.current?.dashboard ?? result;
    }
    const renderedProfileId = dashboardState?.profileId ?? currentProfile?.id;
    if (latestDashboard.current?.profileId === renderedProfileId) {
      setDashboard(result, renderedProfileId);
    }
    return result;
  };

  const createProfile = async (name: string) => {
    const profile = await bridge.createProfile(name);
    await loadProfiles();
    return profile;
  };

  const cloneProfile = async (profileId: string) => {
    const profile = await bridge.cloneProfile(profileId);
    await loadProfiles();
    return profile;
  };

  const deleteProfile = async (profileId: string) => {
    await bridge.deleteProfile(profileId);
    await loadProfiles();
  };

  const renameProfile = async (profileId: string, newName: string) => {
    await bridge.renameProfile(profileId, newName);
    await loadProfiles();
  };

  const switchProfile = async (profileId: string) => {
    pendingProfile.current = profileId;
    try {
      await bridge.switchProfile(profileId);
      await loadProfiles();

      if (bridge.getDashboardForProfile) {
        try {
          const newDashboard = await bridge.getDashboardForProfile(profileId);
          if (newDashboard && pendingProfile.current === profileId) {
            setDashboard(newDashboard, profileId);
          }
        } catch (error) {
          logger.error(
            'Failed to load dashboard for profile:',
            profileId,
            error
          );
        }
      }

      bridge.reloadDashboard();
    } finally {
      if (pendingProfile.current === profileId) {
        pendingProfile.current = undefined;
      }
    }
  };

  const toggleDemoMode = () => {
    const newDemoMode = !isDemoMode;
    setIsDemoMode(newDemoMode);
    bridge.toggleDemoMode?.(newDemoMode);
  };

  return (
    <DashboardContext.Provider
      value={{
        editMode: editMode,
        currentDashboard:
          !profileId || dashboardState?.profileId === profileId
            ? dashboardState?.dashboard
            : undefined,
        dashboardProfileId,
        currentProfile,
        profiles,
        onDashboardUpdated: saveDashboard,
        resetDashboard,
        createProfile,
        cloneProfile,
        deleteProfile,
        renameProfile,
        switchProfile,
        refreshProfiles: loadProfiles,
        bridge,
        version,
        isDemoMode,
        toggleDemoMode,
        containerBoundsInfo,
      }}
    >
      <DemoModeContext.Provider value={isDemoMode}>
        {children}
      </DemoModeContext.Provider>
    </DashboardContext.Provider>
  );
};

export const useDashboard = (): DashboardContextProps => {
  const context = useContext(DashboardContext);
  if (!context) {
    throw new Error('useDashboard must be used within a DashboardProvider');
  }
  return context;
};

/**
 * The dashboard bridge, without requiring a provider.
 *
 * The browser view hands its WebSocket bridge to DashboardProvider and never
 * assigns window.dashboardBridge, so a hook reading only the global sees
 * nothing there and reports every answer as unavailable. Hooks that also run
 * outside a provider fall back to the global, which is what the Electron
 * renderers have.
 */
export const useDashboardBridge = (): DashboardBridge | undefined => {
  const context = useContext(DashboardContext);
  return context?.bridge ?? window.dashboardBridge;
};

export const useGeneralSettings = (): GeneralSettingsType | undefined => {
  const { currentDashboard } = useDashboard();
  return currentDashboard?.generalSettings;
};
