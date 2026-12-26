import type { ManufacturerLogoStyle } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { SettingSelectRow } from './SettingSelectRow';

export function ManufacturerLogoStyleRow({
  value = 'colour',
  onChange,
}: {
  value?: ManufacturerLogoStyle;
  onChange: (style: ManufacturerLogoStyle) => void;
}) {
  const t = useT('common');
  return (
    <SettingSelectRow<ManufacturerLogoStyle>
      title={t('settingsPage.manufacturerLogoStyle')}
      value={value}
      options={[
        { value: 'colour', label: t('settingsPage.logoColour') },
        { value: 'monochrome', label: t('settingsPage.logoMonochrome') },
        { value: 'png', label: t('settingsPage.logoPng') },
      ]}
      onChange={onChange}
    />
  );
}
