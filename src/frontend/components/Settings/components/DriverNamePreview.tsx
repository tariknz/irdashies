import { CheckIcon } from '@phosphor-icons/react';
import type { NameFormat } from '@irdashies/types';

const examples: Record<NameFormat, string> = {
  'name-middlename-surname': 'Max Emilian Verstappen',
  'name-m.-surname': 'Max E. Verstappen',
  'name-surname': 'Max Verstappen',
  'n.-surname': 'M. Verstappen',
  'surname-n.': 'Verstappen M.',
  surname: 'Verstappen',
};

export const DriverNamePreview = ({
  format,
  selected,
  onClick,
}: {
  format: NameFormat;
  selected: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={`settings-control-size relative w-full pr-9 text-sm font-normal rounded-md border cursor-pointer transition-colors text-left ${
      selected
        ? 'border-accent-400 bg-accent-400/10 text-accent-200'
        : 'border-settings-boundary bg-settings-control text-slate-300 hover:bg-settings-hover'
    }`}
  >
    {examples[format]}
    {selected && (
      <CheckIcon
        size={16}
        aria-hidden="true"
        className="absolute top-1/2 right-3 -translate-y-1/2"
      />
    )}
  </button>
);
