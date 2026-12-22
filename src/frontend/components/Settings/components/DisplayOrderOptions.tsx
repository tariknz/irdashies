import {
  type NameFormat,
  type TimeFormat,
  timeFormatOptions,
} from '@irdashies/types';
import { DriverNamePreview } from './DriverNamePreview';

const nameFormats: readonly NameFormat[] = [
  'name-middlename-surname',
  'name-m.-surname',
  'name-surname',
  'n.-surname',
  'surname-n.',
  'surname',
];

export function DriverNameOptions({
  label = 'Name format',
  description,
  formats = nameFormats,
  value = 'name-middlename-surname',
  onChange,
}: {
  label?: string;
  description?: string;
  formats?: readonly NameFormat[];
  value?: NameFormat;
  onChange: (format: NameFormat) => void;
}) {
  return (
    <fieldset className="@container min-w-0">
      <legend className="mb-2 text-sm text-slate-300">{label}</legend>
      {description && (
        <p className="mb-2 text-xs text-slate-400">{description}</p>
      )}
      <div
        className={`grid grid-cols-1 gap-2 ${formats.length === 4 ? '@[22rem]:grid-cols-2 @[44rem]:grid-cols-4' : '@[26rem]:grid-cols-2 @[40rem]:grid-cols-3'}`}
      >
        {formats.map((format) => (
          <DriverNamePreview
            key={format}
            format={format}
            selected={value === format}
            onClick={() => onChange(format)}
          />
        ))}
      </div>
    </fieldset>
  );
}

export function LapTimeFormat({
  value,
  onChange,
}: {
  value: TimeFormat;
  onChange: (format: TimeFormat) => void;
}) {
  return (
    <label className="settings-option-row">
      <span>Time Format</span>
      <select
        className="settings-field"
        value={value}
        onChange={(event) => onChange(event.target.value as TimeFormat)}
      >
        {timeFormatOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
