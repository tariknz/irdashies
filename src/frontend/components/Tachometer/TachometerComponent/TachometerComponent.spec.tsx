import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { Tachometer } from '../TachometerComponent/TachometerComponent';
import { EngineWarnings, type ShiftPointSettings } from '@irdashies/types';

vi.mock('../../../context/TelemetryStore/TelemetryStore', () => ({
  useTelemetryValue: vi.fn(() => 1), // Mock gear 1
}));

describe('Tachometer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const mockCarData = {
    carName: 'Ferrari 296 GT3',
    carId: 'ferrari296gt3',
    carClass: 'GT3',
    ledNumber: 6,
    redlineBlinkInterval: 250,
    ledColor: [
      '#FFFF0000',
      '#FF00FF00',
      '#FF00FF00',
      '#FFFFFF00',
      '#FFFFFF00',
      '#FFFF0000',
      '#FFFF0000',
    ],
    ledRpm: [{}],
  };

  const mockShiftSettings: ShiftPointSettings = {
    enabled: true,
    indicatorType: 'glow',
    indicatorColor: '#00ff00',
    carConfigs: {
      ferrari296gt3: {
        enabled: true,
        carId: 'ferrari296gt3',
        carName: 'Ferrari 296 GT3',
        gearCount: 6,
        redlineRpm: 8000,
        gearShiftPoints: {
          '1': { shiftRpm: 7000 },
        },
      },
    },
  };

  it('renders the correct number of LED lights (10)', () => {
    const { container } = render(<Tachometer rpm={3000} maxRpm={8500} />);
    const ledElements = container.querySelectorAll('.rounded-full.border');
    expect(ledElements.length).toBe(10);
  });

  it('renders car-specific number of LED lights', () => {
    const { container } = render(
      <Tachometer
        rpm={3000}
        maxRpm={8500}
        ledColors={[
          '#FFFF0000',
          '#FF00FF00',
          '#FF00FF00',
          '#FFFFFF00',
          '#FFFFFF00',
          '#FFFF0000',
        ]}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');
    expect(ledElements.length).toBe(5); // ledColors.length - 1 (subtract redline color)
  });

  it('keeps LED size fixed when the car has fewer lights', () => {
    const { container: defaultContainer } = render(
      <Tachometer rpm={3000} maxRpm={8500} />
    );
    const { container: sixLightContainer } = render(
      <Tachometer rpm={3000} maxRpm={8500} carData={mockCarData} />
    );

    const defaultLed = defaultContainer.querySelector(
      '.aspect-square'
    ) as HTMLElement;
    const sixLightLed = sixLightContainer.querySelector(
      '.aspect-square'
    ) as HTMLElement;
    // A 6-light car gets the same LED size as the 10-light default; only
    // the bar gets narrower.
    expect(sixLightLed.style.width).toBe(defaultLed.style.width);
    expect(
      (sixLightContainer.querySelector('#ledcontainer') as HTMLElement).style
        .padding
    ).toBe(
      (defaultContainer.querySelector('#ledcontainer') as HTMLElement).style
        .padding
    );
  });

  it('shrinks LEDs only when there are more than ten lights', () => {
    const sixteenLightCar = { ...mockCarData, ledNumber: 16 };
    const { container: defaultContainer } = render(
      <Tachometer rpm={3000} maxRpm={8500} />
    );
    const { container } = render(
      <Tachometer rpm={3000} maxRpm={8500} carData={sixteenLightCar} />
    );

    const defaultLed = defaultContainer.querySelector(
      '.aspect-square'
    ) as HTMLElement;
    const led = container.querySelector('.aspect-square') as HTMLElement;
    expect(led.style.width).not.toBe(defaultLed.style.width);
  });

  it('lights up correct number of LEDs based on RPM percentage', () => {
    const { container } = render(
      <Tachometer rpm={4250} maxRpm={8500} shiftRpm={7650} />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // Check first 6 LEDs are lit - 4250 RPM is ~55% of 7650 shift RPM
    for (let i = 0; i < 6; i++) {
      const bgColor = (ledElements[i] as HTMLElement).style.backgroundColor;
      expect(bgColor).toBeTruthy();
    }

    // Check remaining LEDs are dark
    for (let i = 6; i < 10; i++) {
      const bgColor = (ledElements[i] as HTMLElement).style.backgroundColor;
      expect(bgColor).toBe('rgb(31, 41, 55)');
    }
  });

  it('shows yellow LEDs at 70-80% RPM range', () => {
    const { container } = render(
      <Tachometer rpm={6375} maxRpm={8500} shiftRpm={7650} />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // Check 8th LED is yellow (index 7)
    const led8Color = (ledElements[7] as HTMLElement).style.backgroundColor;
    expect(led8Color).toBe('rgb(234, 179, 8)'); // Yellow #eab308
  });

  it('blinks purple at the shift point', () => {
    const { container } = render(
      <Tachometer rpm={7650} maxRpm={8500} shiftRpm={7650} />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // From the shift point the bar blinks: first phase is blink purple #9333ea
    const lastLedColor = (ledElements[9] as HTMLElement).style.backgroundColor;
    expect(lastLedColor).toBe('rgb(147, 51, 234)');
  });

  it('blinks purple at the shift threshold even with a car palette', () => {
    render(
      <Tachometer
        rpm={7650}
        maxRpm={8500}
        shiftRpm={7650}
        ledColors={mockCarData.ledColor}
        carData={mockCarData}
      />
    );

    expect(screen.getByLabelText('LED 6').style.backgroundColor).toBe(
      'rgb(147, 51, 234)' // Blink purple #9333ea
    );
    // A palette-covered position must switch too, not just palette-less ones.
    expect(screen.getByLabelText('LED 1').style.backgroundColor).toBe(
      'rgb(147, 51, 234)'
    );
  });

  it('blinks white and purple at the car blink interval', () => {
    vi.useFakeTimers();
    render(
      <Tachometer
        rpm={8300}
        maxRpm={8500}
        shiftRpm={7650}
        ledColors={mockCarData.ledColor}
        carData={mockCarData}
      />
    );
    const lastLed = screen.getByLabelText('LED 6');

    act(() => vi.advanceTimersByTime(200));
    expect(lastLed.style.backgroundColor).toBe('rgb(147, 51, 234)');

    act(() => vi.advanceTimersByTime(50));
    expect(lastLed.style.backgroundColor).toBe('rgb(255, 255, 255)');

    act(() => vi.advanceTimersByTime(250));
    expect(lastLed.style.backgroundColor).toBe('rgb(147, 51, 234)');
  });

  it('blinks at the default 200ms when the car has no blink interval', () => {
    vi.useFakeTimers();
    const noBlinkCarData = { ...mockCarData, redlineBlinkInterval: 0 };
    render(
      <Tachometer
        rpm={8300}
        maxRpm={8500}
        shiftRpm={7650}
        ledColors={noBlinkCarData.ledColor}
        carData={noBlinkCarData}
      />
    );

    expect(screen.getByLabelText('LED 6').style.backgroundColor).toBe(
      'rgb(147, 51, 234)'
    );
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByLabelText('LED 6').style.backgroundColor).toBe(
      'rgb(255, 255, 255)'
    );
  });

  const lmuPalette = [
    '#FF0000FF',
    '#FF00FF00',
    '#FF00FF00',
    '#FFFFFF00',
    '#FFFFFF00',
    '#FFFF0000',
    '#FFFF0000',
    '#FFFFFF00',
    '#FFFFFF00',
    '#FF00FF00',
    '#FF00FF00',
  ];

  const lmuCarData = {
    carName: 'LMU Hypercar',
    carId: 'lmu-hypercar',
    carClass: 'Hypercar',
    ledNumber: 10,
    redlineBlinkInterval: 100,
    ledColor: lmuPalette,
    ledRpm: [{}],
  };

  it('blinks purple at the shift point, not the palette redline', () => {
    const { container } = render(
      <Tachometer
        rpm={7610}
        maxRpm={8008}
        shiftRpm={7610}
        gearRpmThresholds={[
          8008, 7075, 7225, 7385, 7542, 7700, 7700, 7542, 7385, 7225, 7075,
        ]}
        ledColors={lmuPalette}
        carData={lmuCarData}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    expect(ledElements).toHaveLength(10);
    ledElements.forEach((led) => {
      expect((led as HTMLElement).style.backgroundColor).toBe(
        'rgb(147, 51, 234)' // Blink purple #9333ea — the shift signal beats the palette
      );
    });
  });

  it('keeps the car palette below the shift point', () => {
    const { container } = render(
      <Tachometer
        rpm={7100}
        maxRpm={8008}
        shiftRpm={7610}
        gearRpmThresholds={[
          8008, 7075, 7225, 7385, 7542, 7700, 7700, 7542, 7385, 7225, 7075,
        ]}
        ledColors={lmuPalette}
        carData={lmuCarData}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // Outer green LEDs still light from the car palette...
    expect((ledElements[0] as HTMLElement).style.backgroundColor).toBe(
      'rgb(0, 255, 0)'
    );
    expect((ledElements[9] as HTMLElement).style.backgroundColor).toBe(
      'rgb(0, 255, 0)'
    );
    // ...and the centre red pair stays dark below its threshold.
    expect((ledElements[5] as HTMLElement).style.backgroundColor).toBe(
      'rgb(31, 41, 55)'
    );
  });

  it('falls back to the bundled redline when the shift guess is unreachable', () => {
    const { container } = render(
      <Tachometer
        rpm={6545}
        maxRpm={8500}
        shiftRpm={8075}
        shiftRpmIsEstimate
        gearRpmThresholds={[
          6545, 6060, 6060, 6180, 6300, 6420, 6420, 6300, 6180, 6060, 6060,
        ]}
        ledColors={lmuPalette}
        carData={lmuCarData}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    ledElements.forEach((led) => {
      expect((led as HTMLElement).style.backgroundColor).toBe(
        'rgb(147, 51, 234)'
      );
    });
  });

  it('keeps a known shift point above the bundled redline', () => {
    const { container } = render(
      <Tachometer
        rpm={8700}
        maxRpm={9263}
        shiftRpm={8800}
        gearRpmThresholds={[
          8525, 7000, 7100, 7200, 7300, 7400, 7400, 7300, 7200, 7100, 7000,
        ]}
        ledColors={lmuPalette}
        carData={lmuCarData}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // 8800 matches 95% of 9263, but it is a known shift point, not a guess;
    // 8700 is still below it, so no blink yet.
    expect((ledElements[0] as HTMLElement).style.backgroundColor).toBe(
      'rgb(0, 255, 0)'
    );
  });

  it('disables the LED transition while the shift blink is active', () => {
    render(<Tachometer rpm={7650} maxRpm={8500} shiftRpm={7650} />);

    expect(screen.getByLabelText('LED 1')).not.toHaveClass('transition-all');
  });

  it('disables the LED transition while the limiter is engaged', () => {
    render(
      <Tachometer
        rpm={4000}
        maxRpm={8000}
        shiftRpm={7000}
        engineWarnings={EngineWarnings.PitSpeedLimiter}
      />
    );

    expect(screen.getByLabelText('LED 1')).not.toHaveClass('transition-all');
  });

  it('keeps the LED transition below the shift point', () => {
    render(<Tachometer rpm={4000} maxRpm={8000} shiftRpm={7000} />);

    expect(screen.getByLabelText('LED 1')).toHaveClass('transition-all');
  });

  it('anchors the horizontal RPM box to the LED bar', () => {
    const { container } = render(
      <Tachometer
        rpm={4000}
        maxRpm={8000}
        shiftRpm={7000}
        rpmOrientation="horizontal"
      />
    );

    expect(container.querySelector('#ledcontainer')).toHaveClass('relative');
  });

  it('keeps the limiter timer running when RPM crosses the shift point', () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <Tachometer
        rpm={6900}
        maxRpm={8500}
        shiftRpm={7000}
        engineWarnings={EngineWarnings.PitSpeedLimiter}
      />
    );
    const firstLed = screen.getByLabelText('LED 1');

    act(() => vi.advanceTimersByTime(300));
    rerender(
      <Tachometer
        rpm={7100}
        maxRpm={8500}
        shiftRpm={7000}
        engineWarnings={EngineWarnings.PitSpeedLimiter}
      />
    );
    act(() => vi.advanceTimersByTime(100));

    expect(firstLed.style.backgroundColor).toBe('rgb(59, 130, 246)');
  });

  it('anchors temperature boxes outside a narrow LED bar', () => {
    const singleLedCar = {
      ...mockCarData,
      ledNumber: 1,
      ledColor: ['#FFFF0000', '#FF00FF00'],
    };
    render(
      <Tachometer
        rpm={4000}
        maxRpm={8000}
        shiftRpm={7000}
        carData={singleLedCar}
        showOilTemp
        showWaterTemp
        showRpmText
      />
    );

    const oil = screen.getByText('OIL').closest('.absolute');
    const water = screen.getByText('H₂O').closest('.absolute');
    const anchor = oil?.parentElement;

    expect(anchor).toBe(water?.parentElement);
    expect(anchor?.id).not.toBe('ledcontainer');
    expect(anchor).toHaveClass('w-full');
    expect(anchor?.querySelector('#ledcontainer')).not.toBeNull();
  });

  it('handles zero RPM correctly', () => {
    const { container } = render(<Tachometer rpm={0} maxRpm={8500} />);
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // All LEDs should be dark
    ledElements.forEach((led) => {
      expect((led as HTMLElement).style.backgroundColor).toBe(
        'rgb(31, 41, 55)'
      );
    });
  });

  it('handles maximum RPM correctly', () => {
    const { container } = render(
      <Tachometer rpm={8500} maxRpm={8500} shiftRpm={7650} />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // All 10 LEDs should be lit
    expect(ledElements.length).toBe(10);
    const firstLedColor = (ledElements[0] as HTMLElement).style.backgroundColor;
    expect(firstLedColor).toBeTruthy();
  });

  it('keeps the blink interval running while RPM changes above the threshold', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <Tachometer rpm={8300} maxRpm={8500} />
    );

    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender(<Tachometer rpm={8400} maxRpm={8500} />);
    act(() => {
      vi.advanceTimersByTime(100);
    });

    const firstLed = container.querySelectorAll('.rounded-full.border')[0];
    expect((firstLed as HTMLElement).style.backgroundColor).toBe(
      'rgb(255, 255, 255)'
    );
  });

  it('starts a new blink cycle on purple after RPM drops below the threshold', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <Tachometer rpm={8300} maxRpm={8500} />
    );

    act(() => {
      vi.advanceTimersByTime(200);
    });
    // 7000 is below the 7650 shift point, so blinking stops and restarts.
    rerender(<Tachometer rpm={7000} maxRpm={8500} />);
    rerender(<Tachometer rpm={8300} maxRpm={8500} />);

    const firstLed = container.querySelectorAll('.rounded-full.border')[0];
    expect((firstLed as HTMLElement).style.backgroundColor).toBe(
      'rgb(147, 51, 234)'
    );
  });

  it('uses car-specific RPM thresholds when available', () => {
    const gearRpmThresholds = [7500, 4500, 5000, 5500, 6000, 6500, 7000];
    const { container } = render(
      <Tachometer
        rpm={5250}
        maxRpm={8500}
        gearRpmThresholds={gearRpmThresholds}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // At 5250 RPM, should light up LEDs with thresholds <= 5250
    // That would be: 4500, 5000 (indices 1, 2 in the array, so LEDs 0, 1)
    for (let i = 0; i < 2; i++) {
      const bgColor = (ledElements[i] as HTMLElement).style.backgroundColor;
      expect(bgColor).toBeTruthy();
      expect(bgColor).not.toBe('rgb(31, 41, 55)');
    }
  });

  it('renders RPM text display', () => {
    const { container } = render(
      <Tachometer
        rpm={3000}
        maxRpm={8500}
        showRpmText={true}
        rpmOrientation="bottom"
      />
    );

    const rpmDisplay = container.querySelector('#rpm-text');
    expect(rpmDisplay).toBeInTheDocument();
    // toLocaleString in tests uses dot instead of comma
    expect(rpmDisplay?.textContent).toMatch(/3[,.]000/);
  });

  it('renders tachometer with LEDs', () => {
    render(
      <Tachometer
        rpm={5000}
        maxRpm={8000}
        showRpmText={true}
        rpmOrientation="bottom"
        carData={mockCarData}
      />
    );

    // Should render 6 LEDs (based on car data)
    const leds = screen.getAllByLabelText(/LED \d+/);
    expect(leds).toHaveLength(6);
  });

  it('shows RPM text when enabled', () => {
    render(
      <Tachometer
        rpm={5000}
        maxRpm={8000}
        showRpmText={true}
        rpmOrientation="bottom"
        carData={mockCarData}
      />
    );

    expect(screen.getByText('5,000')).toBeInTheDocument();
    expect(screen.getByText('RPM')).toBeInTheDocument();
  });

  it('alternates LEDs red and blue while the pit limiter is engaged', () => {
    vi.useFakeTimers();
    const { container } = render(
      <Tachometer
        rpm={4000}
        maxRpm={8000}
        shiftRpm={7000}
        engineWarnings={EngineWarnings.PitSpeedLimiter}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // Every LED joins the flash, even the ones the RPM has not reached.
    const assertPattern = (evenColor: string, oddColor: string) => {
      ledElements.forEach((led, i) => {
        expect((led as HTMLElement).style.backgroundColor).toBe(
          i % 2 === 0 ? evenColor : oddColor
        );
      });
    };
    assertPattern('rgb(239, 68, 68)', 'rgb(59, 130, 246)');

    // The pattern swaps at the limiter's own slower cadence (400ms).
    act(() => vi.advanceTimersByTime(400));
    assertPattern('rgb(59, 130, 246)', 'rgb(239, 68, 68)');
  });

  it('shows the normal RPM bar when the limiter is off', () => {
    const { container } = render(
      <Tachometer rpm={4000} maxRpm={8000} shiftRpm={7000} engineWarnings={0} />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    expect((ledElements[0] as HTMLElement).style.backgroundColor).toBe(
      'rgb(34, 197, 94)' // Green from the RPM-driven pattern
    );
    expect((ledElements[9] as HTMLElement).style.backgroundColor).toBe(
      'rgb(31, 41, 55)' // Dark: the RPM has not reached the last LED
    );
  });

  it('alternates red and blue instead of shift purple while the limiter is engaged', () => {
    vi.useFakeTimers();
    const { container } = render(
      <Tachometer
        rpm={7100}
        maxRpm={8000}
        shiftRpm={7000}
        engineWarnings={EngineWarnings.PitSpeedLimiter}
      />
    );
    const ledElements = container.querySelectorAll('.rounded-full.border');

    // Above the shift point, but the limiter pattern wins over the blink purple.
    expect((ledElements[0] as HTMLElement).style.backgroundColor).toBe(
      'rgb(239, 68, 68)'
    );
    expect((ledElements[1] as HTMLElement).style.backgroundColor).toBe(
      'rgb(59, 130, 246)'
    );
    act(() => vi.advanceTimersByTime(400));
    expect((ledElements[0] as HTMLElement).style.backgroundColor).toBe(
      'rgb(59, 130, 246)'
    );
  });

  it('shows visual indicator when custom shift point is reached', () => {
    render(
      <Tachometer
        rpm={7100} // Above 7000 RPM shift point
        maxRpm={8000}
        showRpmText={true}
        rpmOrientation="bottom"
        gear={1}
        carData={mockCarData}
        carPath="ferrari296gt3"
        shiftPointSettings={mockShiftSettings}
      />
    );

    expect(screen.getByText('SHIFT')).toBeInTheDocument();
  });

  it('does not show visual indicator when below custom shift point', () => {
    render(
      <Tachometer
        rpm={6500} // Below 7000 RPM shift point
        maxRpm={8000}
        showRpmText={true}
        rpmOrientation="bottom"
        gear={1}
        carData={mockCarData}
        carPath="ferrari296gt3"
        shiftPointSettings={mockShiftSettings}
      />
    );

    expect(screen.queryByText('SHIFT')).not.toBeInTheDocument();
  });

  it('does not show visual indicator when custom shift points are disabled', () => {
    const disabledSettings = { ...mockShiftSettings, enabled: false };

    render(
      <Tachometer
        rpm={7100} // Above 7000 RPM shift point
        maxRpm={8000}
        showRpmText={true}
        rpmOrientation="bottom"
        gear={1}
        carData={mockCarData}
        carPath="ferrari296gt3"
        shiftPointSettings={disabledSettings}
      />
    );

    expect(screen.queryByText('SHIFT')).not.toBeInTheDocument();
  });
  it('uses the canonical car ID for custom shift points', () => {
    render(
      <Tachometer
        rpm={7100}
        maxRpm={8000}
        gear={1}
        carData={mockCarData}
        carPath="Ferrari 296 GT3"
        shiftPointSettings={mockShiftSettings}
      />
    );
    expect(screen.getByText('SHIFT')).toBeInTheDocument();
  });

  it('respects the per-car custom shift point enable switch', () => {
    render(
      <Tachometer
        rpm={7100}
        maxRpm={8000}
        gear={1}
        carData={mockCarData}
        carPath="ferrari296gt3"
        shiftPointSettings={{
          ...mockShiftSettings,
          carConfigs: {
            ferrari296gt3: {
              ...mockShiftSettings.carConfigs.ferrari296gt3,
              enabled: false,
            },
          },
        }}
      />
    );
    expect(screen.queryByText('SHIFT')).not.toBeInTheDocument();
  });
});
