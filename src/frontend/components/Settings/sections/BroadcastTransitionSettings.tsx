import type { ReactNode } from 'react';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import type { BroadcastTransition } from '@irdashies/types';
import { SettingSelectRow } from '../components/SettingSelectRow';
import {
  broadcastTransition,
  broadcastTransitionChanged,
} from '../broadcastModules';
import { BroadcastHeading } from './BroadcastHeading';

const TRANSITION_OPTIONS: { labelKey: string; value: BroadcastTransition }[] = [
  { labelKey: 'settings.transition.random', value: 'random' },
  { labelKey: 'settings.transition.slideLeft', value: 'slide-left' },
  { labelKey: 'settings.transition.slideRight', value: 'slide-right' },
  { labelKey: 'settings.transition.slideUp', value: 'slide-up' },
  { labelKey: 'settings.transition.fade', value: 'fade-in' },
  { labelKey: 'settings.transition.flip', value: 'flip' },
  { labelKey: 'settings.transition.wipe', value: 'wipe' },
  { labelKey: 'settings.transition.zoom', value: 'zoom' },
  { labelKey: 'settings.transition.checker', value: 'checker' },
];

export const BroadcastTransitionSettings = ({
  children,
}: {
  children?: ReactNode;
}) => {
  const t = useT('widgets/broadcast');
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const towerConfig = currentDashboard?.widgets.find(
    (w) => w.id === 'broadcast'
  )?.config;
  const transition = broadcastTransition(towerConfig);
  const setTransition = (pageTransition: BroadcastTransition) => {
    if (!currentDashboard || !onDashboardUpdated) return;
    onDashboardUpdated({
      ...currentDashboard,
      widgets: currentDashboard.widgets.map((w) =>
        w.id === 'broadcast'
          ? { ...w, config: { ...w.config, pageTransition } }
          : w
      ),
    });
  };

  return (
    <div className="h-full space-y-5 overflow-y-auto pr-1 [scrollbar-gutter:stable]">
      <BroadcastHeading title={t('settings.sharedSettings')} />
      <div className="relative pl-4">
        {broadcastTransitionChanged(towerConfig) && (
          <button
            type="button"
            title={t('common:settingsPage.changedReset.tooltip')}
            aria-label={t('settings.transition.reset.ariaLabel')}
            className="absolute -left-2 -top-0.5 flex h-6 w-6 items-center justify-center rounded group"
            onClick={() => setTransition('random')}
          >
            <span className="h-2 w-2 rounded-full bg-accent-400 group-hover:bg-accent-300" />
          </button>
        )}
        <SettingSelectRow<BroadcastTransition>
          title={t('settings.transition.title')}
          description={t('settings.transition.description')}
          value={transition}
          options={TRANSITION_OPTIONS.map(({ labelKey, value }) => ({
            label: t(labelKey),
            value,
          }))}
          onChange={setTransition}
        />
      </div>
      {children}
    </div>
  );
};
