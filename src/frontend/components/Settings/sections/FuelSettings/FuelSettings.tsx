import { useContext } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import { SingleFuelWidgetSettings } from './SingleFuelWidgetSettings';
import { useWidgetInstances } from '../../hooks/useWidgetInstances';
import { SettingsPreviewContext } from '@irdashies/domain/widgetPreview/settingsPreviewContext';

const widgetType = 'fuel';

interface FuelSettingsProps {
  widgetId?: string;
}

export const FuelSettings = ({ widgetId }: FuelSettingsProps) => {
  const sharedPreview = useContext(SettingsPreviewContext);
  const { instances: fuelWidgets, add } = useWidgetInstances(
    widgetType,
    widgetId ?? widgetType
  );

  if (fuelWidgets.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8 text-center space-y-4">
        <h3 className="text-xl font-bold text-slate-200">Fuel Calculator</h3>
        <p className="text-slate-400">No fuel calculator widgets added yet.</p>
        <button
          onClick={add}
          className="flex min-h-9 items-center gap-2 rounded-md bg-accent-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-600"
        >
          <PlusIcon size={20} /> Create New Widget
        </button>
      </div>
    );
  }

  const selectedId = widgetId ?? fuelWidgets[0].id;

  return (
    <div
      className={
        sharedPreview
          ? 'h-full min-h-0 p-1'
          : 'space-y-4 h-full overflow-y-auto p-1'
      }
    >
      <SingleFuelWidgetSettings
        key={selectedId}
        widgetId={selectedId}
        disableInternalScroll={!sharedPreview}
      />
    </div>
  );
};
