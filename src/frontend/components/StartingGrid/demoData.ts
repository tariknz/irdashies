import type { Entry } from '@irdashies/domain/broadcast/gridModel';
import { formatTime } from '@irdashies/utils/time';

const names = [
  'T. Dadswell',
  'C. Winkler',
  'C. Herbigneaux',
  'D. Sawicki',
  'T. Cope',
  'M. Fletcher',
  'N. Isaksen',
  'M. Crisp',
  'C. Daines',
  'G. Larsen',
  'B. Tabone',
  'K. Oterholt',
];
const teams = [
  'Altitude Esports',
  'CoRe SimRacing Legacy',
  'DeltaSport',
  'Fiercely Forward',
  'Olympus eSports',
  'Altitude Esports',
  'IGL Coatings E-Racing',
  'Orion Racing',
  'Varano eSports',
  'Velocity',
  'RCG Racing',
  'Alliance',
];
const classes = [
  { key: 'pro', name: 'Pro', color: 0xffbe55 },
  { key: 'am', name: 'Pro-Am', color: 0x46d4e8 },
];
export const sample: Entry[] = Array.from({ length: 24 }, (_, i) => {
  const n = i % 12;
  const carClass = classes[Math.floor(i / 12)];
  return {
    id: i,
    position: i + 1,
    classPosition: n + 1,
    key: carClass.key,
    label: carClass.name,
    color: carClass.color,
    name: names[n],
    team: teams[n],
    number: String(
      [138, 103, 98, 198, 1, 111, 177, 44, 111, 146, 122, 399][n] +
        (i >= 12 ? 500 : 0)
    ),
    pole: n === 0,
    result:
      n === 0
        ? formatTime(i < 12 ? 96.132 : 97.411)
        : '+' +
          [
            0, 0.018, 0.034, 0.146, 0.18, 0.204, 0.241, 0.264, 0.301, 0.334,
            0.348, 0.371,
          ][n].toFixed(3),
  };
});
