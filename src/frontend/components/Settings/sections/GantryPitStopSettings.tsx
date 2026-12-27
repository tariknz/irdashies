import { useMemo, useRef, useState } from 'react';
import {
  DownloadSimpleIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react';
import { useDashboard, useSessionDrivers } from '@irdashies/context';
import {
  GANTRY_PIT_PROFILES_MAX,
  PIT_PROFILE_LIMITS,
  type PitServiceProfile,
  type PitTyreChange,
} from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { SettingNumberRow } from '../components/SettingNumberRow';
import { SettingsSection } from '../components/SettingSection';
import {
  exportPitProfiles,
  importPitProfiles,
  newPitProfile,
  readGantryPitStops,
  withGantryPitStops,
} from './gantryPitStopEdits';

/** `label` is a translation key. */
const TYRE_FIELDS: { key: PitTyreChange; label: string }[] = [
  { key: 'front', label: 'settings.pitStops.frontTyres' },
  { key: 'rear', label: 'settings.pitStops.rearTyres' },
  { key: 'left', label: 'settings.pitStops.leftSideTyres' },
  { key: 'right', label: 'settings.pitStops.rightSideTyres' },
  { key: 'all', label: 'settings.pitStops.allFourTyres' },
];

const ProfileEditor = ({
  profile,
  onChange,
  onDelete,
}: {
  profile: PitServiceProfile;
  onChange: (profile: PitServiceProfile) => void;
  onDelete: () => void;
}) => {
  const t = useT('widgets/gantry');
  const { tyreSeconds, fuelRate, driverChangeSeconds, fuelPerLap, tankLitres } =
    PIT_PROFILE_LIMITS;
  // The saved name is trimmed, so the field shows what was typed, spaces
  // included, and only follows the saved name when it changes elsewhere.
  const [name, setName] = useState(profile.name);
  const [savedName, setSavedName] = useState(profile.name);
  if (profile.name !== savedName) {
    setSavedName(profile.name);
    if (name.trim() && profile.name !== name.trim()) setName(profile.name);
  }
  return (
    <div className="space-y-3 rounded-lg border border-settings-hover bg-settings-control/40 p-4">
      <div className="flex items-center gap-2">
        <input
          aria-label={t('settings.pitStops.profileName.ariaLabel')}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            onChange({ ...profile, name: event.target.value });
          }}
          onBlur={() => setName(profile.name)}
          className="settings-field flex-1"
        />
        <span className="font-mono text-xs text-slate-400">
          {profile.carPath}
        </span>
        <button
          type="button"
          onClick={onDelete}
          className="settings-button-danger"
        >
          <TrashIcon size={16} />
          {t('common:action.remove')}
        </button>
      </div>
      <SettingNumberRow
        title={t('settings.pitStops.fuelRate.title')}
        description={t('settings.pitStops.fuelRate.description')}
        value={profile.fuelRate}
        min={fuelRate.min}
        max={fuelRate.max}
        step={0.01}
        units={t('common:unit.litresPerSecond')}
        onChange={(value) => onChange({ ...profile, fuelRate: value })}
      />
      {TYRE_FIELDS.map(({ key, label }) => (
        <SettingNumberRow
          key={key}
          title={t(label)}
          description={
            key === 'left'
              ? t('settings.pitStops.sideTyres.description')
              : undefined
          }
          value={profile.tyres[key]}
          min={tyreSeconds.min}
          max={tyreSeconds.max}
          step={0.01}
          units={t('common:unit.second')}
          onChange={(value) =>
            onChange({ ...profile, tyres: { ...profile.tyres, [key]: value } })
          }
        />
      ))}
      <SettingNumberRow
        title={t('settings.pitStops.driverChange.title')}
        description={t('settings.pitStops.driverChange.description')}
        value={profile.driverChangeSeconds}
        min={driverChangeSeconds.min}
        max={driverChangeSeconds.max}
        step={0.5}
        units={t('common:unit.second')}
        onChange={(value) =>
          onChange({ ...profile, driverChangeSeconds: value })
        }
      />
      <SettingNumberRow
        title={t('settings.pitStops.fuelPerLap.title')}
        description={t('settings.pitStops.fuelPerLap.description')}
        value={profile.fuelPerLap}
        min={fuelPerLap.min}
        max={fuelPerLap.max}
        step={0.01}
        units={t('common:unit.litre')}
        onChange={(value) => onChange({ ...profile, fuelPerLap: value })}
      />
      <SettingNumberRow
        title={t('settings.pitStops.tankSize.title')}
        description={t('settings.pitStops.tankSize.description')}
        value={profile.tankLitres}
        min={tankLitres.min}
        max={tankLitres.max}
        step={1}
        units={t('common:unit.litre')}
        onChange={(value) => onChange({ ...profile, tankLitres: value })}
      />
    </div>
  );
};

/** Settings > Gantry > Pit Stops. */
export const GantryPitStopSettings = () => {
  const t = useT('widgets/gantry');
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const drivers = useSessionDrivers();
  const [message, setMessage] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const pitStops = readGantryPitStops(currentDashboard);
  const sessionCars = useMemo(() => {
    const cars = new Map<string, string>();
    for (const driver of drivers ?? []) {
      if (driver.CarIsPaceCar || !driver.CarPath) continue;
      cars.set(driver.CarPath, driver.CarScreenName || driver.CarPath);
    }
    return [...cars].map(([carPath, name]) => ({ carPath, name }));
  }, [drivers]);

  if (!currentDashboard) return null;

  const commit = (profiles: PitServiceProfile[]) =>
    onDashboardUpdated?.(withGantryPitStops(currentDashboard, { profiles }));
  const update = (index: number, profile: PitServiceProfile) =>
    commit(pitStops.profiles.map((p, i) => (i === index ? profile : p)));

  const missing = sessionCars.filter(
    (car) => !pitStops.profiles.some((p) => p.carPath === car.carPath)
  );

  const download = () => {
    const blob = new Blob([exportPitProfiles(pitStops.profiles)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'irdashies-pit-timings.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SettingsSection title={t('settings.pitStops.title')}>
      <p className="text-sm text-slate-400">
        {t('settings.pitStops.description')}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {missing.map((car) => (
          <button
            key={car.carPath}
            type="button"
            onClick={() =>
              commit([
                ...pitStops.profiles,
                newPitProfile(car.carPath, car.name),
              ])
            }
            className="settings-button"
          >
            <PlusIcon size={16} />
            {t('settings.pitStops.addCar', { name: car.name })}
          </button>
        ))}
        <button
          type="button"
          onClick={download}
          disabled={pitStops.profiles.length === 0}
          className="settings-button"
        >
          <DownloadSimpleIcon size={16} />
          {t('common:action.export')}
        </button>
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          className="settings-button"
        >
          <UploadSimpleIcon size={16} />
          {t('common:action.import')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          aria-label={t('settings.pitStops.file.ariaLabel')}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            file
              .text()
              .then((text) => {
                const result = importPitProfiles(pitStops.profiles, text);
                if (!result)
                  return setMessage(t('settings.pitStops.import.notAnExport'));
                commit(result.profiles);
                const sentences = [
                  t('settings.pitStops.import.imported', {
                    count: result.imported,
                  }),
                ];
                if (result.skipped > 0)
                  sentences.push(
                    t('settings.pitStops.import.skipped', {
                      count: result.skipped,
                      max: GANTRY_PIT_PROFILES_MAX,
                    })
                  );
                setMessage(sentences.join(' '));
              })
              .catch(() =>
                setMessage(t('settings.pitStops.import.unreadable'))
              );
          }}
        />
        {message && <span className="text-sm text-slate-400">{message}</span>}
      </div>

      {pitStops.profiles.length === 0 && (
        <p className="text-sm text-slate-400">{t('settings.pitStops.empty')}</p>
      )}
      {pitStops.profiles.map((profile, index) => (
        <ProfileEditor
          key={profile.id}
          profile={profile}
          onChange={(next) => update(index, next)}
          onDelete={() =>
            commit(pitStops.profiles.filter((_, i) => i !== index))
          }
        />
      ))}
    </SettingsSection>
  );
};
