import type { ManufacturerLogoStyle } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import './ManufacturerLogoStyleRow.css';

export function ManufacturerLogoStyleRow({
  value = 'colour',
  onChange,
}: {
  value?: ManufacturerLogoStyle;
  onChange: (style: ManufacturerLogoStyle) => void;
}) {
  const t = useT('common');
  const title = t('settingsPage.manufacturerLogoStyle');
  const labels = {
    colour: t('settingsPage.logoColour'),
    monochrome: t('settingsPage.logoMonochrome'),
    png: t('settingsPage.logoPng'),
  } satisfies Record<ManufacturerLogoStyle, string>;
  return (
    <label className="flex min-h-9 flex-wrap items-center justify-between gap-x-5 gap-y-2 text-sm font-normal text-slate-300">
      {title}
      <select
        aria-label={title}
        className="settings-field manufacturer-logo-style max-w-full"
        data-logo={value}
        value={value}
        onChange={(event) => {
          const style = event.currentTarget.value;
          if (style === 'colour' || style === 'monochrome' || style === 'png')
            onChange(style);
        }}
      >
        {Object.entries(labels).map(([style, label]) => (
          <option key={style} data-logo={style} value={style}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
