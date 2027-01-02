import { useMemo } from 'react';
import { PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { useDashboard, useSessionDrivers } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import type { Driver, ExcludedCar } from '@irdashies/types';
import { SettingsSection } from '../components/SettingSection';
import {
  driverCarKey,
  excludedCarIdxs,
  excludedCarKey,
  isExcludedDriver,
} from '@irdashies/domain/broadcast/excludedCars';
import { broadcastExcludedCars } from '../broadcastModules';

interface SessionCarModel {
  key: string;
  car: ExcludedCar;
  count: number;
}

const sessionCarModels = (
  drivers: readonly Driver[] | undefined
): SessionCarModel[] => {
  const models = new Map<string, SessionCarModel>();
  for (const driver of drivers ?? []) {
    if (driver.CarIsPaceCar || driver.IsSpectator) continue;
    const key = driverCarKey(driver);
    const model = models.get(key);
    if (model) model.count += 1;
    else
      models.set(key, {
        key,
        car: driver.CarModel
          ? {
              carId: driver.CarID,
              name: driver.CarModel,
              model: driver.CarModel,
            }
          : { carId: driver.CarID, name: driver.CarScreenName },
        count: 1,
      });
  }
  return [...models.values()].sort((a, b) =>
    a.car.name.localeCompare(b.car.name)
  );
};

export const BroadcastExcludedCarsSettings = () => {
  const t = useT('widgets/broadcast');
  const countLabel = (count: number) =>
    count
      ? t('settings.excludedCars.inSession', { count })
      : t('settings.excludedCars.notInSession');
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const drivers = useSessionDrivers();
  const towerConfig = currentDashboard?.widgets.find(
    (w) => w.id === 'broadcast'
  )?.config;
  const excludedCars = broadcastExcludedCars(towerConfig);
  const models = useMemo(() => sessionCarModels(drivers), [drivers]);
  const missing = models.filter(
    (m) =>
      !excludedCars.some((car) =>
        isExcludedDriver({ CarID: m.car.carId, CarModel: m.car.model }, car)
      )
  );

  const save = (next: ExcludedCar[]) => {
    if (!currentDashboard || !onDashboardUpdated) return;
    onDashboardUpdated({
      ...currentDashboard,
      widgets: currentDashboard.widgets.map((w) =>
        w.id === 'broadcast'
          ? { ...w, config: { ...w.config, excludedCars: next } }
          : w
      ),
    });
  };

  return (
    <SettingsSection title={t('settings.excludedCars.title')}>
      <p className="text-sm text-slate-400">
        {t('settings.excludedCars.description')}
      </p>

      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {missing.map((model) => (
            <button
              key={model.key}
              type="button"
              onClick={() => save([...excludedCars, model.car])}
              className="settings-button"
            >
              <PlusIcon size={16} />
              {t('settings.excludedCars.add', {
                name: model.car.name,
                details: model.count,
              })}
            </button>
          ))}
        </div>
      )}

      {excludedCars.length === 0 && (
        <p className="text-sm text-slate-400">
          {t('settings.excludedCars.empty')}
        </p>
      )}
      {excludedCars.map((car) => (
        <div
          key={excludedCarKey(car)}
          className="flex items-center gap-2 rounded-lg border border-settings-hover bg-settings-control/40 p-4"
        >
          <span className="flex-1 text-slate-200">{car.name}</span>
          <span className="text-sm text-slate-400">
            {countLabel(excludedCarIdxs(drivers, [car]).size)}
          </span>
          <button
            type="button"
            aria-label={t('settings.excludedCars.remove.ariaLabel', {
              name: car.name,
            })}
            onClick={() =>
              save(
                excludedCars.filter(
                  (c) => excludedCarKey(c) !== excludedCarKey(car)
                )
              )
            }
            className="settings-button-danger"
          >
            <TrashIcon size={16} />
            {t('common:action.remove')}
          </button>
        </div>
      ))}
    </SettingsSection>
  );
};
