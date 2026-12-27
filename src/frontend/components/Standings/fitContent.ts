/**
 * Table classes while a Standings or Relative widget sizes to its content
 * (some column is reactive). Driver and team names size to their text up to
 * a cap, including when the team name is the only name column.
 *
 * Status badges either add width beside the name (`badgesAddWidth`) or share
 * the name's fixed width, so the widget keeps its size when a badge shows.
 *
 * Both widgets' classes are written out in full so Tailwind generates them.
 */
const BASE =
  'w-max [&_td[data-column=driverName]]:max-w-none [&_td[data-column=driverName]]:w-auto [&_td[data-column=teamName]]:w-auto [&_td[data-column=teamName]]:max-w-[150px] [&_td[data-column=pitStatus]]:w-auto [&_[data-driver-name]]:mask-none';

const NAME = {
  standings: {
    badgesAddWidth:
      '[&_[data-driver-name]]:flex-none [&_[data-driver-name]]:w-max [&_[data-driver-name]]:max-w-[10.5rem]',
    fixed: '[&_td[data-column=driverName]>div]:w-[10.5rem]',
  },
  relative: {
    badgesAddWidth:
      '[&_[data-driver-name]]:flex-none [&_[data-driver-name]]:w-max [&_[data-driver-name]]:max-w-[8.5rem]',
    fixed: '[&_td[data-column=driverName]>div]:w-[8.5rem]',
  },
};

export const fitContentTableClass = (
  widget: 'standings' | 'relative',
  fitContent: boolean,
  badgesAddWidth: boolean
) =>
  fitContent
    ? `${BASE} ${NAME[widget][badgesAddWidth ? 'badgesAddWidth' : 'fixed']}`
    : 'w-full';
