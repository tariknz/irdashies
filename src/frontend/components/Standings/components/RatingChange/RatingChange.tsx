import { CaretUpIcon, CaretDownIcon, MinusIcon } from '@phosphor-icons/react';

interface RatingChangeProps {
  value?: number;
  justify?: 'start' | 'center';
  showZero?: boolean;
  /** Appended after the number; LMU's estimated DR change uses '%'. */
  suffix?: string;
}

export const RatingChange = ({
  value,
  justify = 'center',
  showZero = false,
  suffix = '',
}: RatingChangeProps) => {
  if (value === undefined || isNaN(value)) {
    return (
      <span className="text-gray-400">
        <MinusIcon size={10} />
      </span>
    );
  }

  const roundedChange = Math.round(value);
  let text: string;
  let color = 'text-gray-400';
  let icon: React.ReactNode;

  if (roundedChange > 0) {
    text = `${roundedChange}${suffix}`;
    color = 'text-green-400';
    icon = <CaretUpIcon size={10} />;
  } else if (roundedChange < 0) {
    text = `${Math.abs(roundedChange)}${suffix}`;
    color = 'text-red-400';
    icon = <CaretDownIcon size={10} />;
  } else if (showZero) {
    text = `0${suffix}`;
    icon = <MinusIcon size={10} />;
  } else {
    justify = 'center';
    text = '';
    icon = <MinusIcon size={10} className="ml-1" />;
  }

  const justifyClass = justify === 'start' ? 'justify-start' : 'justify-center';

  return (
    <span className={`flex items-center ${justifyClass} gap-0.5 ${color}`}>
      {icon}
      {text}
    </span>
  );
};
