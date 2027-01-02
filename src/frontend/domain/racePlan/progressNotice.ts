import type {
  RacePlanMismatch,
  RacePlanProgressSnapshot,
} from '@irdashies/types';
import type { Translate } from '@irdashies/i18n';

export interface RacePlanNotice {
  kind: 'loading' | 'no-plan' | 'replay';
  title: string;
  hint: string | null;
}

/**
 * What to show instead of the plan, or null when there is a plan to show.
 * Waiting and finished still show the plan.
 */
export const progressNotice = (
  t: Translate,
  snapshot: Pick<RacePlanProgressSnapshot, 'status'> | undefined
): RacePlanNotice | null => {
  if (!snapshot) {
    return {
      kind: 'loading',
      title: t('common:racePlan.waitingForData'),
      hint: null,
    };
  }
  switch (snapshot.status) {
    case 'no-plan':
      return {
        kind: 'no-plan',
        title: t('common:racePlan.noPlan'),
        hint: t('common:racePlan.setUpHint'),
      };
    case 'replay':
      return {
        kind: 'replay',
        title: t('common:racePlan.notInReplays'),
        hint: null,
      };
    default:
      return null;
  }
};

/** "This plan is for a different team and track"; null when it matches. */
export const mismatchText = (
  t: Translate,
  mismatches: readonly RacePlanMismatch[]
): string | null => {
  const team = mismatches.includes('team');
  const track = mismatches.includes('track');
  if (team && track) return t('common:racePlan.differentTeamAndTrack');
  if (team) return t('common:racePlan.differentTeam');
  return track ? t('common:racePlan.differentTrack') : null;
};
