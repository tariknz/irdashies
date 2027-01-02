import {
  InputTraceDrawing as Drawing,
  type InputTraceInput,
  type InputTraceSettings,
} from '@irdashies/frontend/components/Input/InputTrace/inputTraceDrawing';

type History = (limit: number) => InputTraceInput[];
const histories = new WeakMap<Element, History>();

export function bindInputHistory(root: Element, history: History) {
  histories.set(root, history);
}

// The website reuses the app's renderer. Only a canvas inside a recorded
// race gets the preceding samples when its ring buffer starts or resizes.
export class InputTraceDrawing extends Drawing {
  private canvas: HTMLCanvasElement;
  private capacity?: number;
  private requested = 400;

  constructor(context: CanvasRenderingContext2D) {
    super(context);
    this.canvas = context.canvas;
  }

  override configure(settings?: Partial<InputTraceSettings>) {
    super.configure(settings);
    this.requested = settings?.maxSamples ?? 400;
  }

  override sample(input: InputTraceInput) {
    if (this.capacity !== this.requested) {
      this.capacity = this.requested;
      const root = this.canvas.closest('[data-recorded-race]');
      const history = root && histories.get(root);
      if (history) {
        for (const sample of history(this.capacity - 1)) super.sample(sample);
      }
    }
    super.sample(input);
  }
}
