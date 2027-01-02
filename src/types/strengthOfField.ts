export function calculateStrengthOfField(
  ratings: readonly number[]
): number | undefined {
  let ratedDrivers = 0;
  let sumExp = 0;
  for (const rating of ratings) {
    if (!Number.isFinite(rating) || rating <= 0) continue;
    ratedDrivers += 1;
    sumExp += Math.pow(2, -rating / 1600);
  }
  return ratedDrivers > 0
    ? Math.round((1600 / Math.log(2)) * Math.log(ratedDrivers / sumExp))
    : undefined;
}
