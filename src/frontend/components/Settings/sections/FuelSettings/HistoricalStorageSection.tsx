import { useState } from 'react';
import { useFuelStore } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { SettingsSection } from '../../components/SettingSection';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import logger from '@irdashies/utils/logger';
import { settingPropFor } from '../../components/SettingProp';

const SettingProp = settingPropFor('fuel');

export const HistoricalStorageSection = () => {
  const t = useT('widgets/fuel');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ error: boolean; text: string } | null>(
    null
  );
  const clearHistory = async () => {
    setConfirmOpen(false);
    setPending(true);
    setResult(null);
    try {
      await window.fuelCalculatorBridge.clearAllHistory();
      useFuelStore.getState().clearAllData();
      useFuelStore.getState().setQualifyConsumption(null);
      setResult({ error: false, text: t('settings.storage.cleared') });
    } catch (err) {
      logger.error('Failed to clear fuel history:', err);
      setResult({
        error: true,
        text: t('settings.storage.clearFailed'),
      });
    } finally {
      setPending(false);
    }
  };
  return (
    <SettingsSection title={t('settings.storage.title')}>
      <SettingProp path="enableStorage" />
      <SettingProp path="enableLogging" />
      <div className="space-y-3 border-t border-slate-700 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1">
            <span className="text-sm text-slate-300">
              {t('settings.storage.clear.title')}
            </span>
            <p className="text-sm text-slate-400">
              {t('settings.storage.clear.description')}
            </p>
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={() => setConfirmOpen(true)}
            className="settings-button-danger"
          >
            {pending
              ? t('settings.storage.clearing')
              : t('settings.storage.clearAll')}
          </button>
        </div>
        {result && (
          <p
            role={result.error ? 'alert' : 'status'}
            className={
              result.error ? 'text-sm text-red-300' : 'text-sm text-slate-300'
            }
          >
            {result.text}
          </p>
        )}
      </div>
      <ConfirmDialog
        isOpen={confirmOpen}
        title={t('settings.storage.confirm.title')}
        message={t('settings.storage.confirm.message')}
        confirmText={t('settings.storage.clearAll')}
        onConfirm={() => void clearHistory()}
        onCancel={() => setConfirmOpen(false)}
      />
    </SettingsSection>
  );
};
