const MAX_HELD_SAMPLES = 8;
const QUANTUM_STEP = 0.025;
const MAX_SHIFT_SAMPLES = 8;
const SHIFT_JUMP = 0.1;
const SHIFT_RETURN = 0.05;
const BRAKE_ON = 0.05;
const BRAKE_NOISE = 0.025;
const BRAKE_STEP_MAX_SEC = 0.1;

const isBrakeStep = (value: number) => value > 0 && value < BRAKE_NOISE;

export const dropBrakeNoise = (
  brake: Float32Array,
  timeSec: Float32Array,
  length: number
): void => {
  let start = 0;
  while (start < length) {
    if (!isBrakeStep(brake[start])) {
      start += 1;
      continue;
    }
    let end = start + 1;
    while (end < length && isBrakeStep(brake[end])) end += 1;
    const touchesPress =
      (start > 0 && brake[start - 1] >= BRAKE_NOISE) ||
      (end < length && brake[end] >= BRAKE_NOISE);
    const lastedSec = timeSec[Math.min(end, length - 1)] - timeSec[start];
    if (!touchesPress || lastedSec > BRAKE_STEP_MAX_SEC) {
      brake.fill(0, start, end);
    }
    start = end;
  }
};

export const interpolateHeldRuns = (
  values: Float32Array,
  length: number
): void => {
  let start = 0;
  for (let i = 1; i < length; i++) {
    if (values[i] === values[start]) continue;
    const run = i - start;
    const from = values[start];
    const delta = values[i] - from;
    if (
      run > 1 &&
      from > 0 &&
      from < 1 &&
      values[i] > 0 &&
      (run <= MAX_HELD_SAMPLES || Math.abs(delta) <= QUANTUM_STEP)
    ) {
      for (let k = 1; k < run; k++)
        values[start + k] = from + (delta * k) / run;
    }
    start = i;
  }
};

export const removeShiftThrottleSpikes = (
  throttle: Float32Array,
  brake: Float32Array,
  length: number
): void => {
  let i = 1;
  while (i < length) {
    const base = throttle[i - 1];
    const braking = brake[i] > BRAKE_ON;
    const blip = braking && throttle[i] > base + SHIFT_JUMP;
    const cut = !braking && throttle[i] < base - SHIFT_JUMP;
    if (!blip && !cut) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (
      end < length &&
      end - i <= MAX_SHIFT_SAMPLES &&
      brake[end] > BRAKE_ON === braking &&
      (blip
        ? throttle[end] > base + SHIFT_RETURN
        : throttle[end] < base - SHIFT_RETURN)
    ) {
      end += 1;
    }
    const returned =
      end < length &&
      end - i <= MAX_SHIFT_SAMPLES &&
      (blip
        ? throttle[end] <= base + SHIFT_RETURN
        : throttle[end] >= base - SHIFT_RETURN);
    if (!returned) {
      i += 1;
      continue;
    }
    const span = end - i + 1;
    const delta = throttle[end] - base;
    for (let k = i; k < end; k++) {
      throttle[k] = base + (delta * (k - i + 1)) / span;
    }
    i = end;
  }
};
