import { type ReactNode, useCallback } from 'react';
import { SettingCheckboxRow } from './SettingToggleRow';
import { DraggableSettingItem } from './DraggableSettingItem';
import { SortableList } from '../../SortableList';
import { SESSION_BAR_ITEM_LABELS } from '../sessionBarConstants';
import { useT } from '@irdashies/i18n';

export interface SessionBarItemConfig {
  enabled: boolean;
  unit?: 'Metric' | 'Imperial';
  mode?: 'Remaining' | 'Elapsed';
  totalFormat?: 'hh:mm' | 'minimal';
  labelStyle?: 'none' | 'short' | 'minimal';
  speedPosition?: 'left' | 'right';
  hideIfSingleMake?: boolean;
  hideIfSingleDriver?: boolean;
}

interface SessionBarItemsListProps {
  manufacturerLogoStyleRow?: ReactNode;
  items: string[];
  onReorder: (newOrder: string[]) => void;
  getItemConfig: (id: string) => SessionBarItemConfig | undefined;
  updateItemConfig: (id: string, config: Partial<SessionBarItemConfig>) => void;
}

export const SessionBarItemsList = ({
  items,
  manufacturerLogoStyleRow,
  onReorder,
  getItemConfig,
  updateItemConfig,
}: SessionBarItemsListProps) => {
  const t = useT('settings');
  // Move targets and announcements describe the rows users can actually see.
  const wrappedItems = items
    .filter((id) => Boolean(getItemConfig(id)))
    .map((id) => ({ id }));
  const handleReorder = useCallback(
    (newItems: { id: string }[]) => {
      const renderedIds = new Set(newItems.map((item) => item.id));
      let renderedIndex = 0;
      // Unknown/unconfigured saved IDs retain their slots for future recovery.
      onReorder(
        items.map((id) =>
          renderedIds.has(id) ? newItems[renderedIndex++].id : id
        )
      );
    },
    [items, onReorder]
  );

  return (
    <SortableList
      items={wrappedItems}
      onReorder={handleReorder}
      renderItem={(item, sortableProps) => {
        const itemConfig = getItemConfig(item.id);
        if (!itemConfig) return null;
        return (
          <DraggableSettingItem
            key={item.id}
            sortableProps={sortableProps}
            label={t(SESSION_BAR_ITEM_LABELS[item.id])}
            enabled={itemConfig.enabled}
            onToggle={(enabled) => updateItemConfig(item.id, { enabled })}
          >
            {(item.id === 'airTemperature' || item.id === 'trackTemperature') &&
              itemConfig.enabled && (
                <label className="settings-option-row">
                  <span>{t('sessionBar.units.label')}</span>
                  <select
                    aria-label={t('sessionBar.units.ariaLabel', {
                      item: t(SESSION_BAR_ITEM_LABELS[item.id]),
                    })}
                    value={itemConfig.unit ?? 'Metric'}
                    onChange={(e) =>
                      updateItemConfig(item.id, {
                        unit: e.target.value as 'Metric' | 'Imperial',
                      })
                    }
                    className="settings-field"
                  >
                    <option value="Metric">
                      {t('sessionBar.units.celsius')}
                    </option>
                    <option value="Imperial">
                      {t('sessionBar.units.fahrenheit')}
                    </option>
                  </select>
                </label>
              )}

            {item.id === 'wind' && itemConfig.enabled && (
              <div className="settings-option-row">
                <span>{t('sessionBar.speedPosition')}</span>
                <div className="flex gap-2">
                  {(['left', 'right'] as const).map((pos) => {
                    const currentPos = itemConfig.speedPosition ?? 'right';
                    const arrow = (
                      <svg
                        viewBox="50 80 650 720"
                        className="w-3 h-3.5 fill-current shrink-0"
                        style={{ rotate: '-14deg' }}
                      >
                        <path
                          fillRule="nonzero"
                          d="m373.75 91.496c-0.95-1.132-74.87 153.23-164.19 343.02-160.8 341.68-162.27 345.16-156.49 350.27 3.203 2.83 6.954 4.79 8.319 4.34 1.365-0.46 71.171-73.88 155.14-163.1 83.97-89.22 153.66-162.83 154.87-163.56 1.2-0.72 71.42 72.34 156.04 162.29s155.21 163.82 156.95 164.19 5.57-1.19 8.5-3.44c5.04-3.86-3.75-23.46-156.04-348-88.77-189.18-162.15-344.88-163.1-346.01z"
                        />
                      </svg>
                    );
                    return (
                      <button
                        key={pos}
                        type="button"
                        onClick={() =>
                          updateItemConfig(item.id, { speedPosition: pos })
                        }
                        aria-pressed={currentPos === pos}
                        aria-label={t(
                          pos === 'left'
                            ? 'sessionBar.windSpeedLeft.ariaLabel'
                            : 'sessionBar.windSpeedRight.ariaLabel'
                        )}
                        className="settings-button aria-pressed:border-accent-400 aria-pressed:bg-accent-400/10 aria-pressed:text-accent-200"
                      >
                        {pos === 'left' ? (
                          <>
                            <span>7</span>
                            {arrow}
                          </>
                        ) : (
                          <>
                            {arrow}
                            <span>7</span>
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {item.id === 'sessionLaps' && itemConfig.enabled && (
              <label className="settings-option-row">
                <span>{t('sessionBar.mode.label')}</span>
                <select
                  aria-label={t('sessionBar.mode.ariaLabel', {
                    item: t(SESSION_BAR_ITEM_LABELS[item.id]),
                  })}
                  value={itemConfig.mode ?? 'Elapsed'}
                  onChange={(e) =>
                    updateItemConfig(item.id, {
                      mode: e.target.value as 'Elapsed' | 'Remaining',
                    })
                  }
                  className="settings-field"
                >
                  <option value="Elapsed">
                    {t('sessionBar.mode.elapsed')}
                  </option>
                  <option value="Remaining">
                    {t('sessionBar.mode.remaining')}
                  </option>
                </select>
              </label>
            )}

            {item.id === 'manufacturerPosition' && itemConfig.enabled && (
              <>
                {manufacturerLogoStyleRow}
                <SettingCheckboxRow
                  title={t('sessionBar.hideIfSingleMake')}
                  enabled={itemConfig.hideIfSingleMake ?? false}
                  onToggle={(v) =>
                    updateItemConfig(item.id, { hideIfSingleMake: v })
                  }
                />
                <SettingCheckboxRow
                  title={t('sessionBar.hideIfOnlyDriver')}
                  enabled={itemConfig.hideIfSingleDriver ?? false}
                  onToggle={(v) =>
                    updateItemConfig(item.id, { hideIfSingleDriver: v })
                  }
                />
              </>
            )}

            {item.id === 'sessionTime' && itemConfig.enabled && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <label className="flex min-w-0 flex-col gap-1 text-sm text-slate-300">
                  <span>{t('sessionBar.mode.label')}</span>
                  <select
                    aria-label={t('sessionBar.mode.ariaLabel', {
                      item: t(SESSION_BAR_ITEM_LABELS[item.id]),
                    })}
                    value={itemConfig.mode ?? 'Remaining'}
                    onChange={(e) =>
                      updateItemConfig(item.id, {
                        mode: e.target.value as 'Remaining' | 'Elapsed',
                      })
                    }
                    className="settings-field w-full"
                  >
                    <option value="Remaining">
                      {t('sessionBar.mode.remaining')}
                    </option>
                    <option value="Elapsed">
                      {t('sessionBar.mode.elapsed')}
                    </option>
                  </select>
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-sm text-slate-300">
                  <span>{t('sessionBar.format.label')}</span>
                  <select
                    aria-label={t('sessionBar.format.ariaLabel', {
                      item: t(SESSION_BAR_ITEM_LABELS[item.id]),
                    })}
                    value={itemConfig.totalFormat ?? 'minimal'}
                    onChange={(e) =>
                      updateItemConfig(item.id, {
                        totalFormat: e.target.value as 'hh:mm' | 'minimal',
                      })
                    }
                    className="settings-field w-full"
                  >
                    <option value="minimal">2:34</option>
                    <option value="hh:mm">00:12:34</option>
                  </select>
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-sm text-slate-300">
                  <span>{t('sessionBar.labels.label')}</span>
                  <select
                    aria-label={t('sessionBar.labels.ariaLabel', {
                      item: t(SESSION_BAR_ITEM_LABELS[item.id]),
                    })}
                    value={itemConfig.labelStyle ?? 'minimal'}
                    onChange={(e) =>
                      updateItemConfig(item.id, {
                        labelStyle: e.target.value as
                          'none' | 'short' | 'minimal',
                      })
                    }
                    className="settings-field w-full"
                  >
                    <option value="minimal">
                      {t('sessionBar.labels.minimal')}
                    </option>
                    <option value="short">
                      {t('sessionBar.labels.short-labels')}
                    </option>
                    <option value="none">{t('sessionBar.labels.hide')}</option>
                  </select>
                </label>
              </div>
            )}
          </DraggableSettingItem>
        );
      }}
    />
  );
};
