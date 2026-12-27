import { GlobalFlags } from '@irdashies/types';

/** Its words are `common:flag.<name>`. */
export type FlagName =
  | 'black'
  | 'checkered'
  | 'red'
  | 'disqualified'
  | 'meatball'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'debris'
  | 'white'
  | 'none';

export interface FlagInfo {
  flag: FlagName;
  color: string;
}

export const getFlag = (sessionFlags: number): FlagInfo => {
  /**
    Flag Priority Hierarchy:
    BLACK FLAG / FURLED 
    CHECKERED 
    RED 
    DISQUALIFIED 
    MEATBALL (Only if both Servicible and Repair bits are set)
    YELLOW (Includes Waving, Caution, and CautionWaving)
    GREEN 
    BLUE FLAG 
    DEBRIS (Track surface hazard)
    WHITE (Final lap)
    NO FLAG
  */

  // 1. ABSOLUTE PRIORITY Too important in iracing to put any other flag above it
  if (sessionFlags & (GlobalFlags.Black | GlobalFlags.Furled)) {
    return { flag: 'black', color: 'bg-black text-white' };
  }

  // 2. CRITICAL SESSION STATUS
  if (sessionFlags & GlobalFlags.Checkered)
    return { flag: 'checkered', color: 'bg-white text-black' };
  if (sessionFlags & GlobalFlags.Red)
    return { flag: 'red', color: 'bg-red-600' };
  if (sessionFlags & GlobalFlags.Disqualify)
    return { flag: 'disqualified', color: 'bg-black text-red-600' };

  // 3. MECHANICAL / MEATBALL
  const meatballMask = GlobalFlags.Servicible | GlobalFlags.Repair;
  if ((sessionFlags & meatballMask) === meatballMask) {
    return { flag: 'meatball', color: 'bg-orange-600' };
  }

  // 4. TRACK CAUTIONS
  if (
    sessionFlags &
    (GlobalFlags.Yellow |
      GlobalFlags.YellowWaving |
      GlobalFlags.Caution |
      GlobalFlags.CautionWaving)
  ) {
    return { flag: 'yellow', color: 'bg-yellow-400 text-black' };
  }

  // 5. RACING STATE
  if (sessionFlags & (GlobalFlags.Green | GlobalFlags.StartGo)) {
    return { flag: 'green', color: 'bg-green-600' };
  }

  // 6. INFO FLAGS
  if (sessionFlags & GlobalFlags.Blue)
    return { flag: 'blue', color: 'bg-blue-600' };
  if (sessionFlags & GlobalFlags.Debris)
    return { flag: 'debris', color: 'bg-yellow-400' };
  if (sessionFlags & GlobalFlags.White)
    return { flag: 'white', color: 'bg-white text-black' };

  return { flag: 'none', color: 'bg-slate-500' };
};
