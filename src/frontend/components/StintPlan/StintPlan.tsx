import { useMemo } from 'react';
import {
  buildStintPlanView,
  mismatchText,
  progressNotice,
} from '@irdashies/domain';
import type { StintPlanConfig } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { useStintPlanData } from './hooks/useStintPlanData';
import {
  BoxRow,
  DriftRow,
  FuelRow,
  NextRow,
  StintHeader,
  StintPlanBanner,
  StintPlanFrame,
  StintPlanNotice,
} from './components/StintPlanRows';

export type StintPlanProps = Partial<StintPlanConfig> & { embedded?: boolean };

export const StintPlan = ({
  background,
  showElapsedTime = true,
  showFuel = true,
  showNextDriver = true,
}: StintPlanProps) => {
  const t = useT('widgets/stintplan');
  const { snapshot, planState } = useStintPlanData();

  const view = useMemo(
    () =>
      snapshot
        ? buildStintPlanView(t, snapshot, planState, {
            showElapsed: showElapsedTime,
          })
        : null,
    [t, snapshot, planState, showElapsedTime]
  );

  const opacity = background?.opacity ?? 80;
  const notice = progressNotice(t, snapshot ?? undefined);
  if (notice || !snapshot || !view) {
    return (
      <StintPlanFrame opacity={opacity}>
        <StintPlanNotice
          title={notice?.title ?? t('common:racePlan.waitingForData')}
          hint={notice?.hint ?? null}
        />
      </StintPlanFrame>
    );
  }

  const mismatch = mismatchText(t, snapshot.mismatches);
  const racing = snapshot.status === 'racing';
  const next =
    showNextDriver && view.nextDriverName && view.nextStart ? (
      <NextRow
        label={view.nextLabel ?? t('common:racePlan.next')}
        driverName={view.nextDriverName}
        start={view.nextStart}
      />
    ) : null;

  return (
    <StintPlanFrame opacity={opacity}>
      {mismatch && <StintPlanBanner text={mismatch} />}
      {snapshot.status === 'waiting' ? (
        <>
          <StintHeader
            stintLabel={t('state.waitingGreenFlag')}
            driverName={null}
            clashes={view.clashes.clashes}
            warnings={view.clashes.warnings}
            text={view.clashes.text}
          />
          {next}
        </>
      ) : (
        <>
          <StintHeader
            stintLabel={racing ? view.stintLabel : t('state.raceFinished')}
            driverName={racing ? view.driverName : null}
            clashes={racing ? view.clashes.clashes : 0}
            warnings={racing ? view.clashes.warnings : 0}
            text={view.clashes.text}
          />
          {racing && (
            <BoxRow
              lapLabel={view.lapLabel}
              boxKind={view.boxKind}
              boxLabel={view.boxLabel}
            />
          )}
          {racing && showFuel && view.fuelVisible && (
            <FuelRow
              target={view.fuelTarget}
              actual={view.fuelActual}
              level={view.fuelLevel}
            />
          )}
          {racing && next}
          {view.driftText && (
            <DriftRow text={view.driftText} level={view.driftLevel} />
          )}
        </>
      )}
    </StintPlanFrame>
  );
};
