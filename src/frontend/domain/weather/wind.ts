export const getWindIntensityClass = (speed?: number) => {
  if (speed === undefined) return 'text-white';
  if (speed < 5) return 'text-white';
  if (speed < 15) return 'text-sky-300';
  if (speed < 30) return 'text-emerald-300';
  if (speed < 40) return 'text-orange-300';

  return 'text-red-400';
};
