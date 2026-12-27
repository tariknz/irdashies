import { ManufacturerLogoContext } from './ManufacturerLogoContext';
import { images, badgeName } from './manufacturerArtwork';
import { memo, useState, useContext } from 'react';
import { LMU_CAR_ID_BASE } from '@irdashies/types';
import carLogoImage from '../../../assets/img/car_manufacturer.png';
import lmuCarLogoImage from '../../../assets/img/lmu_car_manufacturer.png';
import { CAR_ID_TO_CAR_MANUFACTURER } from './carManufacturerMapping';
import {
  CAR_MANUFACTURER_SPRITE_POSITIONS,
  SPRITES_PER_ROW,
  SPRITES_PER_COLUMN,
} from './carManufacturerSpritePositions';
import {
  LMU_MANUFACTURER_SPRITE_POSITIONS,
  LMU_SPRITES_PER_ROW,
  LMU_SPRITES_PER_COLUMN,
} from './lmuManufacturerSpritePositions';

interface CarManufacturerProps {
  carId: number;
  className?: string;
}

// Both the vector and the fallback sheet are selected by car ID.
export const CarManufacturer = memo(({ carId }: CarManufacturerProps) => {
  const style = useContext(ManufacturerLogoContext);
  const [failedUrl, setFailedUrl] = useState<string>();
  const carData = CAR_ID_TO_CAR_MANUFACTURER[carId];
  const carManufacturer = carData?.manufacturer || 'unknown';
  const isLmu = carId >= LMU_CAR_ID_BASE;

  const positions = isLmu
    ? LMU_MANUFACTURER_SPRITE_POSITIONS
    : CAR_MANUFACTURER_SPRITE_POSITIONS;

  // 0 is not a car, it is the absence of one: resolveLmuCarId returns it when
  // no marque matches the vehicle name, and iRacing's own ids start at 1.
  // Letting it through drew the iRacing sheet's `unknown` cell -- `isLmu` is
  // false at 0, so an LMU car with an unrecognised marque got a logo from the
  // wrong game entirely.
  if (carId <= 0 || !(carManufacturer in positions)) {
    return null;
  }

  const url =
    style === 'png'
      ? undefined
      : images.get(
          badgeName(carManufacturer, isLmu) +
            (style === 'monochrome' ? '-mono.svg' : '.svg')
        );
  if (url && url !== failedUrl) {
    return (
      <img
        alt=""
        src={url}
        className="inline-block size-[1em] min-w-[1em] max-w-none shrink-0 object-contain"
        style={{
          transform: 'scale(1.25)',
          filter:
            style === 'monochrome' ? 'brightness(0) invert(1)' : undefined,
        }}
        onError={() => setFailedUrl(url)}
      />
    );
  }

  const position = positions[carManufacturer];
  const perRow = isLmu ? LMU_SPRITES_PER_ROW : SPRITES_PER_ROW;
  const perColumn = isLmu ? LMU_SPRITES_PER_COLUMN : SPRITES_PER_COLUMN;
  const spriteSizeEm = 1;
  const backgroundSize = `${perRow * spriteSizeEm}em ${perColumn * spriteSizeEm}em`;
  const backgroundPosition = `${-position.x * spriteSizeEm}em ${-position.y * spriteSizeEm}em`;

  return (
    <span
      className="inline-block w-[1em] h-[1em] bg-no-repeat"
      style={{
        backgroundImage: `url(${isLmu ? lmuCarLogoImage : carLogoImage})`,
        backgroundSize,
        backgroundPosition,
        // Static badges do not need a forced compositor layer per car.
        transform: 'scale(1.25)',
      }}
    />
  );
});

CarManufacturer.displayName = 'CarManufacturer';
