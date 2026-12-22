import { useId } from 'react';
import { useDashboard } from '@irdashies/context';
import type { WidgetCorners } from '@irdashies/types';
import { ToggleSwitch } from './ToggleSwitch';

const CORNERS: { key: keyof WidgetCorners; label: string }[] = [
  { key: 'tl', label: 'Top Left' },
  { key: 'tr', label: 'Top Right' },
  { key: 'bl', label: 'Bottom Left' },
  { key: 'br', label: 'Bottom Right' },
];

const DEFAULT_CORNER_PX = 6;
const MAX_CORNER_PX = 32;

interface WidgetCornerSettingsProps {
  widgetId: string;
  /** Draws the divider between these and the widget's own settings below. */
  separated?: boolean;
}

/** Overrides the general Corner Radius for one widget, corner by corner. */
export const WidgetCornerSettings = ({
  widgetId,
  separated = false,
}: WidgetCornerSettingsProps) => {
  const id = useId();
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const widget = currentDashboard?.widgets.find((w) => w.id === widgetId);
  if (!currentDashboard || !widget) return null;

  const corners = widget.corners;
  const setCorners = (next: WidgetCorners | undefined) => {
    onDashboardUpdated?.((dashboard) => ({
      ...dashboard,
      widgets: dashboard.widgets.map((w) => {
        if (w.id !== widgetId) return w;
        const updated = { ...w, corners: next };
        if (!next) delete updated.corners;
        return updated;
      }),
    }));
  };

  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      className={`space-y-2 ${separated ? 'border-b border-slate-700 pb-3' : ''}`}
    >
      <div className="flex min-h-9 max-w-xl items-center justify-between gap-3">
        <span
          id={`${id}-label`}
          className="text-md text-slate-300"
          title="Off: this widget uses General > Corner Radius. On: set each corner of this widget yourself."
        >
          Override Corner Radius
        </span>
        <ToggleSwitch
          ariaLabelledBy={`${id}-label`}
          enabled={!!corners}
          onToggle={(enabled) =>
            setCorners(
              enabled
                ? {
                    tl: DEFAULT_CORNER_PX,
                    tr: DEFAULT_CORNER_PX,
                    br: DEFAULT_CORNER_PX,
                    bl: DEFAULT_CORNER_PX,
                  }
                : undefined
            )
          }
        />
      </div>
      {corners && (
        <div className="grid max-w-xl grid-cols-2 gap-x-5 gap-y-2">
          {CORNERS.map(({ key, label }) => (
            <label key={key} className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-sm text-slate-400">
                {label}
              </span>
              <input
                type="range"
                min={0}
                max={MAX_CORNER_PX}
                step={1}
                value={corners[key]}
                aria-valuetext={`${corners[key]} pixels`}
                onChange={(e) =>
                  setCorners({ ...corners, [key]: Number(e.target.value) })
                }
                className="h-6 w-full min-w-0 cursor-pointer accent-accent-400"
              />
              <output className="w-10 text-right text-sm tabular-nums text-slate-300">
                {corners[key]}px
              </output>
            </label>
          ))}
        </div>
      )}
    </div>
  );
};
