import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, TrashIcon, WarningIcon } from '@phosphor-icons/react';
import { useDashboard } from '@irdashies/context';
import {
  GANTRY_DOCK_MAX_PANELS,
  GANTRY_DOCK_PANEL_LABELS,
  GANTRY_DOCK_WIDGET_TYPES,
  resolveDockPanels,
  type DashboardLayout,
  type DashboardWidget,
  type GantryDockConfig,
  type GantryDockPanel,
  type GantryDockWidgetType,
  type ResolvedDockPanel,
} from '@irdashies/types';
import { useT, type Translate } from '@irdashies/i18n';
import { SortableList } from '../../SortableList';
import { DraggableSettingItem } from '../components/DraggableSettingItem';
import { SettingButtonGroupRow } from '../components/SettingButtonGroupRow';
import { SettingDivider } from '../components/SettingDivider';
import { SettingsSection } from '../components/SettingSection';
import { SettingToggleRow } from '../components/SettingToggleRow';
import {
  createGantryFuelLayout,
  newDockPanelId,
  newGantryFuelId,
  readGantryDock,
  removeDockPanel,
  withGantryDock,
} from './gantryDockEdits';

const NO_SOURCE = '';

const isFuel = (widget: DashboardWidget) =>
  (widget.type || widget.id) === 'fuel';

const sourceLabel = ({ id, placement }: DashboardWidget, t: Translate) => {
  if (placement === 'gantry')
    return t('settings.panel.gantryOnlyLayout', { id });
  return id === 'fuel'
    ? t('settings.panel.useOverlayFuelCalculator')
    : t('settings.panel.useOverlayLayout', { id });
};

/** A panel that shows a single-instance widget can only appear once. */
const isTypeTaken = (
  type: GantryDockWidgetType,
  panels: readonly GantryDockPanel[],
  exceptId?: string
) =>
  type !== 'fuel' &&
  panels.some((panel) => panel.type === type && panel.id !== exceptId);

const selectClass = 'settings-field';
const smallButtonClass =
  'flex items-center gap-1 px-2 py-1 text-xs rounded border transition-colors';

interface PanelRowProps {
  resolved: ResolvedDockPanel;
  panels: readonly GantryDockPanel[];
  fuelWidgets: readonly DashboardWidget[];
  onTypeChange: (panelId: string, type: GantryDockWidgetType) => void;
  onSourceChange: (panelId: string, widgetId: string | undefined) => void;
  onCreateGantryFuel: (panelId: string) => void;
  onRemove: (panelId: string, deleteLayout: boolean) => void;
  onEdit: (settingsPath: string) => void;
}

const PanelRowControls = ({
  resolved,
  panels,
  fuelWidgets,
  onTypeChange,
  onSourceChange,
  onCreateGantryFuel,
  onRemove,
  onEdit,
}: PanelRowProps) => {
  const t = useT('widgets/gantry');
  const { panel } = resolved;
  const panelLabel = t(GANTRY_DOCK_PANEL_LABELS[panel.type]);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const linked = resolved.status === 'ready' ? resolved.widget : undefined;
  const usesGantryLayout = linked?.placement === 'gantry';
  const usedElsewhere = new Set(
    panels.filter((p) => p.id !== panel.id).map((p) => p.widgetId)
  );

  const handleRemove = () => {
    if (usesGantryLayout) setConfirmingRemove(true);
    else onRemove(panel.id, false);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={t('settings.panel.type.ariaLabel')}
          className={selectClass}
          value={panel.type}
          onChange={(e) =>
            onTypeChange(panel.id, e.target.value as GantryDockWidgetType)
          }
        >
          {GANTRY_DOCK_WIDGET_TYPES.map((type) => (
            <option
              key={type}
              value={type}
              disabled={isTypeTaken(type, panels, panel.id)}
            >
              {t(GANTRY_DOCK_PANEL_LABELS[type])}
            </option>
          ))}
        </select>

        {panel.type === 'fuel' && (
          <select
            aria-label={t('common:settingsPage.source')}
            className={selectClass}
            value={panel.widgetId ?? NO_SOURCE}
            onChange={(e) =>
              onSourceChange(panel.id, e.target.value || undefined)
            }
          >
            {!panel.widgetId && (
              <option value={NO_SOURCE}>
                {t('settings.panel.chooseFuelLayout')}
              </option>
            )}
            {resolved.status === 'removed' && (
              <option value={panel.widgetId} disabled>
                {t('settings.panel.removedLayout', { id: panel.widgetId })}
              </option>
            )}
            {fuelWidgets.map((widget) => (
              <option
                key={widget.id}
                value={widget.id}
                disabled={usedElsewhere.has(widget.id)}
              >
                {sourceLabel(widget, t)}
              </option>
            ))}
          </select>
        )}

        <div className="flex-1" />

        <button
          type="button"
          onClick={handleRemove}
          aria-label={t('settings.panel.remove.ariaLabel')}
          title={t('settings.panel.remove.ariaLabel')}
          className="p-1 rounded text-slate-400 hover:text-red-300 hover:bg-settings-hover"
        >
          <TrashIcon size={16} />
        </button>
      </div>

      {panel.type === 'fuel' ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onCreateGantryFuel(panel.id)}
            className={`settings-button-primary`}
          >
            <PlusIcon size={12} /> {t('settings.panel.createFuelLayout')}
          </button>
          {linked && (
            <button
              type="button"
              onClick={() => onEdit(`/settings/${linked.id}`)}
              className={`${smallButtonClass} bg-slate-700 hover:bg-settings-hover text-slate-200 border-settings-boundary`}
            >
              {t('settings.panel.editFuelLayout')}
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span>
            {t('settings.panel.usesWidgetSettings', { panel: panelLabel })}
          </span>
          <button
            type="button"
            onClick={() => onEdit(`/settings/${panel.type}`)}
            className="text-accent-400 hover:text-accent-300 underline"
          >
            {t('settings.panel.editWidgetSettings', { panel: panelLabel })}
          </button>
        </div>
      )}

      {resolved.status === 'removed' && (
        <p className="flex items-center gap-1 text-xs text-amber-300">
          <WarningIcon size={14} />
          {panel.type === 'fuel'
            ? t('settings.panel.fuelLayoutRemoved')
            : t('settings.panel.widgetMissing', { panel: panelLabel })}
        </p>
      )}

      {confirmingRemove && (
        <div className="flex flex-wrap items-center gap-2 p-2 rounded bg-slate-800 border border-settings-boundary text-xs text-slate-300">
          <span className="flex-1">
            {t('settings.panel.deleteLayoutQuestion')}
          </span>
          <button
            type="button"
            onClick={() => onRemove(panel.id, true)}
            className={`${smallButtonClass} bg-red-900/50 hover:bg-red-900 text-red-200 border-red-800`}
          >
            {t('settings.panel.deleteLayout')}
          </button>
          <button
            type="button"
            onClick={() => onRemove(panel.id, false)}
            className={`${smallButtonClass} bg-slate-700 hover:bg-settings-hover text-slate-200 border-settings-boundary`}
          >
            {t('settings.panel.keepLayout')}
          </button>
          <button
            type="button"
            onClick={() => setConfirmingRemove(false)}
            className="px-2 py-1 text-slate-400 hover:text-slate-200"
          >
            {t('common:action.cancel')}
          </button>
        </div>
      )}
    </div>
  );
};

/** Settings > Gantry > Docked Panels. */
export const GantryDockSettings = () => {
  const t = useT('widgets/gantry');
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const navigate = useNavigate();
  if (!currentDashboard) return null;

  const dock = readGantryDock(currentDashboard);
  // The editor lists every panel, so resolve as if the dock were on.
  const resolved = resolveDockPanels(
    withGantryDock(currentDashboard, (current) => ({
      ...current,
      enabled: true,
    }))
  ).panels;
  const fuelWidgets = currentDashboard.widgets.filter(isFuel);

  const commit = (next: DashboardLayout) => onDashboardUpdated?.(next);
  const updateDock = (
    update: (current: GantryDockConfig) => GantryDockConfig
  ) => commit(withGantryDock(currentDashboard, update));
  const updatePanel = (
    panelId: string,
    update: (panel: GantryDockPanel) => GantryDockPanel
  ) =>
    updateDock((current) => ({
      ...current,
      panels: current.panels.map((p) => (p.id === panelId ? update(p) : p)),
    }));

  const addPanel = (type: GantryDockWidgetType) =>
    updateDock((current) => ({
      ...current,
      panels: [...current.panels, { id: newDockPanelId(), type }],
    }));

  const createGantryFuel = (panelId: string) => {
    const widgetId = newGantryFuelId();
    commit(createGantryFuelLayout(currentDashboard, panelId, widgetId));
    navigate(`/settings/${widgetId}`);
  };

  const full = dock.panels.length >= GANTRY_DOCK_MAX_PANELS;

  return (
    <SettingsSection title={t('settings.dockedPanels')}>
      <SettingToggleRow
        title={t('settings.showDockedPanels.title')}
        description={t('settings.showDockedPanels.description')}
        enabled={dock.enabled}
        onToggle={(enabled) =>
          updateDock((current) => ({ ...current, enabled }))
        }
      />

      <SettingButtonGroupRow<GantryDockConfig['arrangement']>
        title={t('settings.arrangement.title')}
        description={t('settings.arrangement.description')}
        value={dock.arrangement}
        options={[
          { label: t('settings.sideBySide'), value: 'row' },
          { label: t('settings.tabs'), value: 'tabs' },
        ]}
        onChange={(arrangement) =>
          updateDock((current) => ({ ...current, arrangement }))
        }
      />

      <SettingDivider />

      <div>
        <h4 className="text-md font-medium text-slate-300">
          {t('settings.panels')}
        </h4>
        <p className="text-sm text-slate-500 mt-1">
          {t('settings.panels.description', { max: GANTRY_DOCK_MAX_PANELS })}
        </p>
      </div>

      {resolved.length === 0 ? (
        <p className="text-sm text-slate-500 italic">
          {t('settings.panels.empty')}
        </p>
      ) : (
        <SortableList
          items={resolved.map((r) => ({ id: r.panel.id, resolved: r }))}
          onReorder={(items) =>
            updateDock((current) => ({
              ...current,
              panels: items.map((item) => item.resolved.panel),
            }))
          }
          renderItem={({ resolved: row }, sortableProps) => (
            <DraggableSettingItem
              key={row.panel.id}
              label={t(GANTRY_DOCK_PANEL_LABELS[row.panel.type])}
              enabled
              onToggle={() => undefined}
              showToggle={false}
              sortableProps={sortableProps}
            >
              <PanelRowControls
                resolved={row}
                panels={dock.panels}
                fuelWidgets={fuelWidgets}
                onTypeChange={(panelId, type) =>
                  updatePanel(panelId, (p) => ({ id: p.id, type }))
                }
                onSourceChange={(panelId, widgetId) =>
                  updatePanel(panelId, (p) => ({ ...p, widgetId }))
                }
                onCreateGantryFuel={createGantryFuel}
                onRemove={(panelId, deleteLayout) =>
                  commit(
                    removeDockPanel(currentDashboard, panelId, deleteLayout)
                  )
                }
                onEdit={(path) => navigate(path)}
              />
            </DraggableSettingItem>
          )}
        />
      )}

      <div className="flex flex-wrap gap-2">
        {GANTRY_DOCK_WIDGET_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            disabled={full || isTypeTaken(type, dock.panels)}
            onClick={() => addPanel(type)}
            className={`${smallButtonClass} bg-slate-700 hover:bg-settings-hover text-slate-200 border-settings-boundary disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            <PlusIcon size={12} />{' '}
            {t('settings.panels.add', {
              panel: t(GANTRY_DOCK_PANEL_LABELS[type]),
            })}
          </button>
        ))}
      </div>
    </SettingsSection>
  );
};
