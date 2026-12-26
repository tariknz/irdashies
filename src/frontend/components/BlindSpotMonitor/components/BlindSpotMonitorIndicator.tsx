import { CarLeftRight } from '@irdashies/types';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@irdashies/i18n';

export interface BlindSpotMonitorIndicatorProps {
  side: 'left' | 'right';
  bgOpacity?: number;
  percent: number;
  state: CarLeftRight;
  width?: number;
  borderSize?: number;
  indicatorColor?: number;
  visible: boolean;
  disableTransition: boolean;
}

export const BlindSpotMonitorIndicator = ({
  side,
  bgOpacity,
  percent,
  state,
  width,
  borderSize,
  indicatorColor,
  visible,
  disableTransition,
}: BlindSpotMonitorIndicatorProps) => {
  const isTwoCars =
    state === CarLeftRight.Cars2Left || state === CarLeftRight.Cars2Right;
  // Translation percentages use the indicator's own height (50% of its
  // container), so double the former top percentage to keep identical motion.
  const translateY = `${50 - percent * 150}%`;
  const widthPx = `${width ?? 20}px`;
  const t = useT('widgets/blindspotmonitor');
  const indicatorColorHex = `#${(indicatorColor ?? 16096779).toString(16).padStart(6, '0')}`;
  // Looked up here, because the indicator renders for every step it moves.
  const twoCarsText = useMemo(
    () =>
      state === CarLeftRight.Cars2Left
        ? t('twoCars.left.short')
        : t('twoCars.right.short'),
    [t, state]
  );
  const transitionTimeoutRef = useRef<number | null>(null);
  const [enableTransition, setEnableTransition] = useState(false);

  useEffect(() => {
    if (transitionTimeoutRef.current) {
      clearTimeout(transitionTimeoutRef.current);
      transitionTimeoutRef.current = null;
    }

    if (visible && !disableTransition && !enableTransition) {
      setEnableTransition(false);
      transitionTimeoutRef.current = window.setTimeout(() => {
        setEnableTransition(true);
      }, 33);
    } else if (disableTransition || !visible) {
      setEnableTransition(false);
    }

    return () => {
      if (transitionTimeoutRef.current) {
        clearTimeout(transitionTimeoutRef.current);
      }
    };
  }, [visible, disableTransition, enableTransition]);

  return (
    <div
      className={`absolute inset-y-0 ${side === 'left' ? 'left-0' : 'right-0'}`}
      style={{ display: visible ? 'block' : 'none' }}
    >
      <div
        className={`absolute inset-y-0 rounded-full ${side === 'left' ? 'left-0' : 'right-0'} overflow-hidden`}
        style={{
          backgroundColor:
            bgOpacity !== undefined && bgOpacity > 0
              ? `rgba(0, 0, 0, ${bgOpacity / 100})`
              : 'transparent',
          borderStyle: 'solid',
          borderWidth: `${borderSize ?? 1}px`,
          borderColor:
            bgOpacity !== undefined && bgOpacity > 0
              ? `rgba(0, 0, 0, ${bgOpacity / 100})`
              : 'transparent',
          width: widthPx,
        }}
      >
        <div
          className={`absolute top-0 rounded-full h-[50%] left-1/2 -translate-x-1/2 flex items-center justify-center`}
          style={{
            transform: `translateY(${translateY})`,
            width: widthPx,
            backgroundColor: indicatorColorHex,
            transition: enableTransition ? 'transform 0.04s linear' : 'none',
          }}
        ></div>

        {isTwoCars && (
          <div
            className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 ${
              side === 'left' ? 'rotate-180' : ''
            } bg-black/70 px-2 py-0.5 rounded-full text-amber-500 text-xs font-semibold whitespace-nowrap animate-blink text-shadow-md`}
            style={{
              writingMode: 'vertical-rl',
              textOrientation: 'mixed',
            }}
          >
            {twoCarsText}
          </div>
        )}
      </div>
    </div>
  );
};
