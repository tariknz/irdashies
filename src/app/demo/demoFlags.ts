export type DemoFlagPatch = (
  flags: readonly number[] | undefined,
  carIdx: number,
  bits: number
) => number[];

export const createDemoFlagPatch = (): DemoFlagPatch => {
  let source: readonly number[] | undefined;
  let patchedCar = -1;
  let patchedBits = 0;
  let patched: number[] = [];
  return (flags, carIdx, bits) => {
    if (
      flags !== source ||
      carIdx !== patchedCar ||
      bits !== patchedBits ||
      !source
    ) {
      source = flags;
      patchedCar = carIdx;
      patchedBits = bits;
      const next = [...(flags ?? [])];
      next[carIdx] = (next[carIdx] ?? 0) | bits;
      patched = next;
    }
    return patched;
  };
};
