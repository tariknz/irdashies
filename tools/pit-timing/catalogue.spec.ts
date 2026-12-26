import { expect, it } from 'vitest';
import { buildCatalogue } from './catalogue';

const key = '10:30:600';
const rows = Array.from({ length: 5 }, (_, index) => [
  [
    '2',
    JSON.stringify({
      [key]: { seconds: 17 + index, count: 1, driver: 'private' },
      'fuel10:imsa:20': { seconds: 3, count: 9 },
      'merge:10:30:600': { seconds: -1, count: 1 },
      private: { seconds: 14, count: 7 },
    }),
    JSON.stringify([
      { key, race: 'a'.repeat(24), seconds: 17, count: 3 },
      { key, race: String(index).repeat(24), seconds: 17, count: 4 },
    ]),
  ],
]);

it('publishes only consensus fields and separates spectator and player votes', () => {
  const output = buildCatalogue({ results: rows });
  expect(JSON.parse(output ?? 'null')).toEqual({
    version: 1,
    timings: {
      [key]: { seconds: 19, spread: 2, contributors: 5 },
      ['observed:' + key]: { seconds: 17, spread: 2, contributors: 5 },
      'fuel10:imsa:20': { seconds: 3, spread: 0.1, contributors: 5 },
      'merge:10:30:600': { seconds: -1, spread: 0.5, contributors: 5 },
    },
  });
});

it('never publishes from a partial query or without consensus', () => {
  expect(buildCatalogue({ results: [] })).toBeNull();
  expect(buildCatalogue({ results: rows.slice(1) })).toBeNull();
  expect(() => buildCatalogue({ results: rows, hasMore: true })).toThrow();
  expect(() => buildCatalogue({ results: rows, error: 'timeout' })).toThrow();
  expect(() => buildCatalogue({ results: [...rows, []] })).toThrow();
  expect(() =>
    buildCatalogue({ results: Array(10001).fill(rows[0]) })
  ).toThrow();
});
