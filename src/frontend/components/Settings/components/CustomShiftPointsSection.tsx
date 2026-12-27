import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react';
import { useState, useEffect, useId } from 'react';
import type { ShiftPointSettings } from '@irdashies/types';
import { getAvailableCars } from '@irdashies/utils/carData';
import logger from '@irdashies/utils/logger';
import { ToggleSwitch } from './ToggleSwitch';
import { SettingToggleRow } from './SettingToggleRow';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';

export const DEFAULT_SHIFT_RPM_RATIO = 0.9;
const MIN_SHIFT_RPM = 1000;

interface CurrentModelCar {
  carId: string;
  redlineRpm: number;
  gearCount: number;
  shiftRpm: number;
}

export const CustomShiftPointsSection = ({
  shiftPoints: customShiftPoints,
  onChange,
  enableDescription,
  currentModelCar,
}: {
  shiftPoints: ShiftPointSettings;
  onChange: (shiftPoints: ShiftPointSettings) => void;
  enableDescription: string;
  currentModelCar?: CurrentModelCar;
}) => {
  const t = useT('settings');
  const fieldId = useId();
  const [expandedCarId, setExpandedCarId] = useState<string | null>(null);
  const [availableCars, setAvailableCars] = useState<
    ReturnType<typeof getAvailableCars>
  >([]);
  const [selectedCarId, setSelectedCarId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingValues, setEditingValues] = useState<Record<string, string>>(
    {}
  );

  const updateCustomShiftPoints = (updates: Partial<ShiftPointSettings>) => {
    onChange({ ...customShiftPoints, ...updates });
  };

  useEffect(() => {
    const loadAvailableCars = () => {
      if (!customShiftPoints.enabled || availableCars.length > 0) return;

      setLoading(true);
      try {
        const cars = getAvailableCars().sort((a, b) =>
          a.carName.localeCompare(b.carName)
        );

        setAvailableCars(cars);
      } catch (err) {
        logger.error('Failed to load cars:', err);
        setError(t('customShiftPoints.loadFailed'));
      } finally {
        setLoading(false);
      }
    };

    loadAvailableCars();
  }, [customShiftPoints.enabled, availableCars.length, t]);

  const addCurrentModelCar = (car: CurrentModelCar) => {
    const gearShiftPoints: Record<string, { shiftRpm: number }> = {};
    for (let i = 1; i <= car.gearCount; i++) {
      gearShiftPoints[i.toString()] = { shiftRpm: car.shiftRpm };
    }
    updateCustomShiftPoints({
      carConfigs: {
        ...customShiftPoints.carConfigs,
        [car.carId]: {
          enabled: true,
          carId: car.carId,
          carName: car.carId,
          gearCount: car.gearCount,
          redlineRpm: car.redlineRpm,
          gearShiftPoints,
        },
      },
    });
    setSelectedCarId('');
  };

  const addCar = () => {
    if (currentModelCar && selectedCarId === currentModelCar.carId) {
      addCurrentModelCar(currentModelCar);
      return;
    }
    const selectedCar = availableCars.find((c) => c.carId === selectedCarId);
    if (!selectedCar) return;

    const ledRpmData = (selectedCar.ledRpm?.[0] || {}) as Record<
      string,
      number[]
    >;

    let redlineRpm = 8000;
    if (selectedCar.ledRpm?.[0]) {
      const allRpms = Object.values(ledRpmData).flat();
      redlineRpm = Math.max(...allRpms);
    }

    const gearKeys = Object.keys(ledRpmData).filter(
      (key) =>
        key !== 'N' && key !== 'R' && !isNaN(Number(key)) && Number(key) > 0
    );

    const gearCount =
      gearKeys.length > 0 ? Math.max(...gearKeys.map(Number)) : 6;
    const gearShiftPoints: Record<string, { shiftRpm: number }> = {};
    const defaultShiftRpm = Math.round(redlineRpm * DEFAULT_SHIFT_RPM_RATIO);

    for (let i = 1; i <= gearCount; i++) {
      const gearKey = i.toString();
      const gearData = ledRpmData[gearKey];

      gearShiftPoints[gearKey] = {
        shiftRpm: gearData
          ? Math.max(...gearData)
          : Math.max(MIN_SHIFT_RPM, defaultShiftRpm),
      };
    }

    updateCustomShiftPoints({
      carConfigs: {
        ...customShiftPoints.carConfigs,
        [selectedCarId]: {
          enabled: true,
          carId: selectedCarId,
          carName: selectedCar.carName,
          gearCount,
          redlineRpm,
          gearShiftPoints,
        },
      },
    });

    setSelectedCarId('');
  };

  const toggleCar = (carId: string, enabled: boolean) => {
    updateCustomShiftPoints({
      carConfigs: {
        ...customShiftPoints.carConfigs,
        [carId]: {
          ...customShiftPoints.carConfigs[carId],
          enabled,
        },
      },
    });
  };

  const updateShiftPoint = (carId: string, gear: string, shiftRpm: number) => {
    const car = customShiftPoints.carConfigs[carId];
    if (!car) return;

    updateCustomShiftPoints({
      carConfigs: {
        ...customShiftPoints.carConfigs,
        [carId]: {
          ...car,
          gearShiftPoints: {
            ...car.gearShiftPoints,
            [gear]: { shiftRpm },
          },
        },
      },
    });
  };

  const deleteCar = (carId: string) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { [carId]: _removed, ...rest } = customShiftPoints.carConfigs;
    updateCustomShiftPoints({
      carConfigs: rest,
    });
  };

  const configuredCars = Object.values(customShiftPoints.carConfigs);
  const availableToAdd = availableCars.filter(
    (c) => !customShiftPoints.carConfigs[c.carId]
  );
  const canAddCurrentModelCar =
    !!currentModelCar && !customShiftPoints.carConfigs[currentModelCar.carId];

  return (
    <div className="space-y-3">
      <SettingToggleRow
        title={t('customShiftPoints.enable')}
        description={enableDescription}
        enabled={customShiftPoints.enabled ?? false}
        onToggle={(enabled) => updateCustomShiftPoints({ enabled })}
      />

      {configuredCars.length > 0 && (
        <div className="text-md text-slate-300">
          {t('customShiftPoints.carCount', { cars: configuredCars.length })}
        </div>
      )}

      {customShiftPoints.enabled && (
        <div className="space-y-4 border-slate-700 pl-4">
          <div className="bg-slate-800/40 border border-slate-700 rounded p-3 text-xs">
            <div className="flex items-start gap-2">
              <div className="flex-1">
                <p className="text-slate-200 mb-1">
                  {t('customShiftPoints.demoCar.title')}
                </p>
                <p className="text-slate-400">
                  <Trans
                    t={t}
                    i18nKey="customShiftPoints.demoCar.description"
                    components={{ 1: <strong /> }}
                  />
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor={`${fieldId}-type`}
              className="text-sm text-slate-300"
            >
              {t('customShiftPoints.indicatorType.title')}
            </label>
            <select
              id={`${fieldId}-type`}
              value={customShiftPoints.indicatorType}
              onChange={(e) =>
                updateCustomShiftPoints({
                  indicatorType: e.target.value as 'glow' | 'pulse' | 'border',
                })
              }
              className="settings-field w-full"
            >
              <option value="glow">
                {t('customShiftPoints.indicatorType.glow')}
              </option>
              <option value="pulse">
                {t('customShiftPoints.indicatorType.pulse')}
              </option>
              <option value="border">
                {t('customShiftPoints.indicatorType.border')}
              </option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={`${fieldId}-color`}
              className="text-sm text-slate-300"
            >
              {t('customShiftPoints.indicatorColor')}
            </label>
            <input
              type="color"
              id={`${fieldId}-color`}
              value={customShiftPoints.indicatorColor}
              onChange={(e) =>
                updateCustomShiftPoints({ indicatorColor: e.target.value })
              }
              className="h-9 w-14 rounded border border-settings-boundary bg-settings-control cursor-pointer"
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor={`${fieldId}-car`}
              className="text-sm text-slate-300"
            >
              {t('customShiftPoints.addCar')}
            </label>
            <div className="flex gap-2">
              <select
                id={`${fieldId}-car`}
                value={selectedCarId}
                onChange={(e) => setSelectedCarId(e.target.value)}
                className="settings-field flex-1"
                disabled={loading}
              >
                <option value="">{t('customShiftPoints.selectCar')}</option>
                {canAddCurrentModelCar && (
                  <option value={currentModelCar.carId}>
                    {t('customShiftPoints.currentCar', {
                      car: currentModelCar.carId,
                    })}
                  </option>
                )}
                {availableToAdd.map((car) => (
                  <option key={car.carId} value={car.carId}>
                    {car.carName}
                  </option>
                ))}
              </select>
              <button
                onClick={addCar}
                disabled={!selectedCarId || loading}
                className="settings-button-primary"
              >
                {t('common:action.add')}
              </button>
            </div>
            {error && <p className="text-xs text-red-400">{error}</p>}
          </div>

          {configuredCars.length > 0 && (
            <div className="space-y-2">
              <label className="text-xs text-slate-400">
                {t('customShiftPoints.configuredCars')}
              </label>
              <div className="space-y-2">
                {configuredCars.map((car) => (
                  <div
                    key={car.carId}
                    className="rounded-md border border-slate-700 p-3 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            setExpandedCarId(
                              expandedCarId === car.carId ? null : car.carId
                            )
                          }
                          type="button"
                          aria-label={t('customShiftPoints.car.ariaLabel', {
                            car: car.carName,
                          })}
                          aria-expanded={expandedCarId === car.carId}
                          aria-controls={`${fieldId}-${car.carId}`}
                          className="settings-button h-9 w-9 shrink-0 p-0"
                        >
                          <span aria-hidden="true">
                            {expandedCarId === car.carId ? (
                              <CaretDownIcon size={16} />
                            ) : (
                              <CaretRightIcon size={16} />
                            )}
                          </span>
                        </button>
                        <span className="text-sm text-white">
                          {car.carName}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <ToggleSwitch
                          ariaLabel={t(
                            'customShiftPoints.car.enable.ariaLabel',
                            { car: car.carName }
                          )}
                          enabled={car.enabled}
                          onToggle={(enabled) => toggleCar(car.carId, enabled)}
                        />
                        <button
                          aria-label={t(
                            'customShiftPoints.car.delete.ariaLabel',
                            { car: car.carName }
                          )}
                          onClick={() => deleteCar(car.carId)}
                          className="settings-button-danger"
                        >
                          {t('common:action.delete')}
                        </button>
                      </div>
                    </div>

                    {expandedCarId === car.carId && (
                      <div
                        id={`${fieldId}-${car.carId}`}
                        className="space-y-3 pt-3 border-t border-slate-700"
                      >
                        <p className="text-xs text-slate-400">
                          {t('customShiftPoints.car.redline', {
                            rpm: car.redlineRpm,
                          })}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {Object.entries(car.gearShiftPoints).map(
                            ([gear, { shiftRpm }]) => (
                              <div
                                key={gear}
                                className="flex items-center gap-2"
                              >
                                <label className="text-xs text-slate-400 w-12">
                                  {t('customShiftPoints.car.gear', { gear })}
                                </label>
                                <input
                                  aria-label={t(
                                    'customShiftPoints.car.gear.ariaLabel',
                                    { car: car.carName, gear }
                                  )}
                                  type="number"
                                  value={
                                    editingValues[`${car.carId}-${gear}`] ??
                                    shiftRpm
                                  }
                                  onChange={(e) => {
                                    const key = `${car.carId}-${gear}`;
                                    setEditingValues({
                                      ...editingValues,
                                      [key]: e.target.value,
                                    });
                                  }}
                                  onBlur={(e) => {
                                    const value = parseInt(e.target.value);
                                    if (
                                      !isNaN(value) &&
                                      value >= MIN_SHIFT_RPM
                                    ) {
                                      updateShiftPoint(car.carId, gear, value);
                                    }
                                    const key = `${car.carId}-${gear}`;
                                    setEditingValues(
                                      Object.fromEntries(
                                        Object.entries(editingValues).filter(
                                          ([k]) => k !== key
                                        )
                                      )
                                    );
                                  }}
                                  className="settings-field flex-1"
                                  min={MIN_SHIFT_RPM}
                                  max={car.redlineRpm}
                                />
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
