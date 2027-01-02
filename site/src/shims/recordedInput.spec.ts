import { expect, it, vi } from 'vitest';
import { bindInputHistory, InputTraceDrawing } from './recordedInput';

it('loads history only for the recorded canvas and only when its buffer starts or resizes', () => {
  const root = document.createElement('div');
  root.dataset.recordedRace = '';
  const history = vi.fn((limit: number) =>
    Array.from({ length: limit }, () => ({ throttle: 0.8 }))
  );
  bindInputHistory(root, history);
  const canvas = document.createElement('canvas');
  const context = { canvas } as CanvasRenderingContext2D;
  const explorer = new InputTraceDrawing(context);
  explorer.configure();
  explorer.sample({});
  expect(history).not.toHaveBeenCalled();
  root.append(canvas);
  const race = new InputTraceDrawing(context);
  for (const maxSamples of [400, 400, 80]) {
    race.configure({ maxSamples });
    race.sample({ throttle: 1 });
  }
  expect(history.mock.calls).toEqual([[399], [79]]);
});
