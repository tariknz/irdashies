import { expect, it } from 'vitest';
import { IncidentPace } from './incidentPace';

it('requires two cars from the same class and section before using provisional pace', () => {
  const pace = new IncidentPace();
  const read = () => pace.speed(3, 7, 0.2, 5000, 5);
  pace.observe(1, 7, 0.2, 5000, 5, 180);
  pace.observe(1, 7, 0.201, 5000, 5, 190);
  pace.observe(2, 8, 0.2, 5000, 5, 200);
  pace.observe(2, 7, 0.3, 5000, 5, 200);
  expect(read()).toBe(0);
  pace.observe(2, 7, 0.202, 5000, 5, 170);
  expect(read()).toBe(170);
  expect(pace.speed(3, 7, 0.2, 5000, 5, false)).toBe(0);
  expect(pace.speed(3, 7, 0.2, 5000, 1)).toBe(0);
  pace.reset();
  expect(read()).toBe(0);
});
