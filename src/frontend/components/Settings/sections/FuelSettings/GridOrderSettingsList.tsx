import { SortableList } from '../../../SortableList';
import { FuelWidgetSettings } from '@irdashies/types';
import { useT, type Translate } from '@irdashies/i18n';
import { SettingNumberRow } from '../../components/SettingNumberRow';
import { DraggableSettingItem } from '../../components/DraggableSettingItem';

interface SortableRow {
  id: string;
  label: string;
  configKey: keyof FuelWidgetSettings['config'];
}

export const getSortableRows = (
  avgLapsCount: number,
  t: Translate
): SortableRow[] => [
  {
    id: 'curr',
    label: t('settings.grid.currentLap'),
    configKey: 'showCurrentLap',
  },
  {
    id: 'avg',
    label: t('settings.grid.averageLaps', { laps: avgLapsCount }),
    configKey: 'show3LapAvg',
  },
  {
    id: 'avg10',
    label: t('settings.grid.average10Laps'),
    configKey: 'show10LapAvg',
  },
  { id: 'max', label: t('settings.grid.max'), configKey: 'showMax' },
  {
    id: 'last',
    label: t('common:settingsPage.lastLap'),
    configKey: 'showLastLap',
  },
  { id: 'min', label: t('settings.grid.min'), configKey: 'showMin' },
  {
    id: 'qual',
    label: t('settings.grid.qualifyMax'),
    configKey: 'showQualifyConsumption',
  },
];

export const GridOrderSettingsList = ({
  itemsOrder,
  onReorder,
  settings,
  handleConfigChange,
}: {
  itemsOrder: string[];
  onReorder: (newOrder: string[]) => void;
  settings: FuelWidgetSettings;
  handleConfigChange: (changes: Partial<FuelWidgetSettings['config']>) => void;
}) => {
  const t = useT('widgets/fuel');
  const rows = getSortableRows(settings.config.avgLapsCount || 3, t);
  const validIds = rows.map((r: SortableRow) => r.id);
  const items = itemsOrder
    .filter((id) => validIds.includes(id))
    .map((id) => {
      const row = rows.find((r: SortableRow) => r.id === id);
      return row ? { ...row } : null;
    })
    .filter((r): r is SortableRow => r !== null);

  rows.forEach((def: SortableRow) => {
    if (!items.find((i) => i.id === def.id)) items.push(def);
  });

  return (
    <SortableList
      items={items}
      onReorder={(newItems) => onReorder(newItems.map((i) => i.id))}
      renderItem={(row, sortableProps) => {
        const isEnabled = settings.config[row.configKey] as boolean;

        return (
          <DraggableSettingItem
            key={row.id}
            label={row.label}
            enabled={isEnabled}
            onToggle={(val) => {
              if (val && !itemsOrder.includes(row.id)) {
                onReorder([...itemsOrder, row.id]);
              }
              handleConfigChange({ [row.configKey]: val });
            }}
            sortableProps={sortableProps}
          >
            {row.id === 'avg' && isEnabled && (
              <SettingNumberRow
                compact
                title={t('settings.grid.averageLapsCount')}
                value={settings.config.avgLapsCount ?? 3}
                min={1}
                max={50}
                step={1}
                onChange={(v) => handleConfigChange({ avgLapsCount: v })}
              />
            )}
          </DraggableSettingItem>
        );
      }}
    />
  );
};
