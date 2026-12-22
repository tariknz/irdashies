/**
 * Whether `Compound` draws anything for these readings. LMU reports an unknown
 * compound as -1: a car whose readings are all unknown shows nothing, while a
 * mixed set still shows its four wheels even if one of them is unknown.
 */
export const compoundShows = (
  tireCompound: number | undefined,
  wheelCompounds?: readonly number[]
): boolean => {
  if (tireCompound === undefined) return false;
  const wheels = wheelCompounds?.length === 4 ? wheelCompounds : undefined;
  if (wheels && wheels.some((wheel) => wheel !== wheels[0])) return true;
  return (wheels ? wheels[0] : tireCompound) >= 0;
};
