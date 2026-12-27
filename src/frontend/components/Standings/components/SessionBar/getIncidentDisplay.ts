export const getIncidentDisplay = (
  incidents: number,
  initial: number | string | undefined | null,
  subsequent: number | string | undefined | null,
  limit: number | string | undefined | null
): string => {
  const unlimited = limit === 'unlimited' || !limit;
  const limitLabel = unlimited ? '∞' : limit;

  if (
    !unlimited &&
    initial &&
    initial !== 'unlimited' &&
    (initial as number) >= (limit as number)
  ) {
    initial = undefined;
  }

  if (!initial || initial === 'unlimited') {
    return `${incidents} / ${limitLabel} x`;
  }

  if (!subsequent || subsequent === 'unlimited') {
    if (incidents < (initial as number)) {
      return `${incidents} / ${initial} / ${limitLabel} x`;
    }
    return `${incidents} / ${limitLabel} x`;
  }

  if (incidents < (initial as number)) {
    return `${incidents} / ${initial} / ${limitLabel} x`;
  }

  const initialNum = initial as number;
  const subsequentNum = subsequent as number;

  const roundsCompleted = Math.floor((incidents - initialNum) / subsequentNum);
  const nextPenalty = initialNum + (roundsCompleted + 1) * subsequentNum;

  if (!unlimited && nextPenalty >= (limit as number)) {
    return `${incidents} / ${limitLabel} x`;
  }

  return `${incidents} / ${nextPenalty} / ${limitLabel} x`;
};
