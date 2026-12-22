import { useSessionDrivers } from '@irdashies/context';
import { calculateStrengthOfField, type Driver } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { useMemo } from 'react';
import { getCarClassDisplayName } from './getCarClassDisplayName';

export interface CarClassStats {
  shortName: string;
  color: number;
  total: number;
  sof: number | undefined;
}

interface InternalStats {
  color: number;
  total: number;
  drivers: Driver[];
}

export const useCarClassStats = () => {
  const t = useT('widgets/standings');
  const sessionDrivers = useSessionDrivers();

  return useMemo(() => {
    // Only include actual race participants
    const raceDrivers = sessionDrivers?.filter(
      (driver) => !driver.IsSpectator && !driver.CarIsPaceCar
    );

    const intermediate = raceDrivers?.reduce(
      (acc, driver) => {
        if (acc[driver.CarClassID]) {
          acc[driver.CarClassID].total += 1;
          acc[driver.CarClassID].drivers.push(driver);
          return acc;
        }

        acc[driver.CarClassID] = {
          total: 1,
          color: driver.CarClassColor,
          drivers: [driver],
        };

        return acc;
      },
      {} as Record<string, InternalStats>
    );

    return intermediate
      ? Object.fromEntries(
          Object.entries(intermediate).map(([classId, stats]) => {
            return [
              classId,
              {
                shortName: getCarClassDisplayName(
                  Number(classId),
                  stats.drivers,
                  t
                ),
                color: stats.color,
                total: stats.total,
                sof: calculateStrengthOfField(
                  stats.drivers.map((driver) => driver.IRating)
                ),
              } as CarClassStats,
            ];
          })
        )
      : undefined;
  }, [sessionDrivers, t]);
};
