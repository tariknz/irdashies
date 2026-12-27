import type { FlagName } from '@irdashies/utils/getFlag';

/** this function reads the name of a flag and returns the corresponding text color class */

export const getTextColorClass = (flag: FlagName) => {
  if (flag === 'none') return 'text-slate-500';
  if (flag === 'green') return 'text-green-500';
  if (flag === 'yellow') return 'text-yellow-400';
  if (flag === 'blue') return 'text-blue-500';
  if (flag === 'red') return 'text-red-500';
  if (flag === 'white') return 'text-white';
  if (flag === 'meatball') return 'text-orange-500';
  if (flag === 'debris') return 'text-yellow-400';
  if (flag === 'checkered') return 'text-white';
  if (flag === 'black') return 'text-white';
  if (flag === 'disqualified') return 'text-red-500';
  return 'text-white';
};
