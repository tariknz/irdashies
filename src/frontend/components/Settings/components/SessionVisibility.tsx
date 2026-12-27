import {
  BaseWidgetSettings,
  DEFAULT_SESSION_KEYS,
  SessionVisibilitySettings,
} from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { SettingToggleRow } from '../components/SettingToggleRow';

type SessionKey = keyof SessionVisibilitySettings;

interface SessionVisibilityProps {
  sessionVisibility: SessionVisibilitySettings;
  handleConfigChange: (newConfig: BaseWidgetSettings['config']) => void;
  /** Sessions offered, in order; a widget may leave some out or add some. */
  sessions?: readonly SessionKey[];
}

export const SessionVisibility = ({
  sessionVisibility,
  handleConfigChange,
  sessions = DEFAULT_SESSION_KEYS,
}: SessionVisibilityProps) => {
  const t = useT('common');
  return (
    <div className="space-y-4">
      {sessions.map((key) => (
        <SettingToggleRow
          key={key}
          title={t(`sessionType.${key}`)}
          enabled={sessionVisibility[key] ?? true}
          onToggle={(enabled) =>
            handleConfigChange({
              sessionVisibility: { ...sessionVisibility, [key]: enabled },
            })
          }
        />
      ))}
    </div>
  );
};
