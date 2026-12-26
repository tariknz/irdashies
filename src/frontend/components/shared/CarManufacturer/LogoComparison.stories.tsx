import { images, badgeName } from './manufacturerArtwork';
import type { Meta, StoryObj } from '@storybook/react-vite';
import iracing from '../../../assets/img/car_manufacturer.png';
import lmu from '../../../assets/img/lmu_car_manufacturer.png';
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

const meta = {
  title: 'shared/CarManufacturer/Logo comparison',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;
export default meta;

const sheets = [
  {
    name: 'iRacing',
    url: iracing,
    positions: CAR_MANUFACTURER_SPRITE_POSITIONS,
    cols: SPRITES_PER_ROW,
    rows: SPRITES_PER_COLUMN,
  },
  {
    name: 'LMU',
    url: lmu,
    positions: LMU_MANUFACTURER_SPRITE_POSITIONS,
    cols: LMU_SPRITES_PER_ROW,
    rows: LMU_SPRITES_PER_COLUMN,
  },
];
const sizes = [16, 24, 32, 48, 64];
const labels: Record<string, string> = {
  bmw: 'BMW',
  bmwm: 'BMW M',
  astonmartin: 'Aston Martin',
  dodgeram: 'RAM',
  fia: 'FIA',
  hpd: 'HPD / HRC',
  iracing: 'iRacing',
  mclaren: 'McLaren',
  ruf: 'RUF',
  scca: 'SCCA',
  srx: 'SRX',
  vw: 'Volkswagen',
  skipbarber: 'Skip Barber',
  hertzteamjota: 'Hertz Team JOTA',
  isottafraschini: 'Isotta Fraschini',
  mercedesamg: 'Mercedes-AMG',
  studio397: 'Studio 397',
  adess: 'ADESS',
};

function Comparison({ sheet }: { sheet: (typeof sheets)[number] }) {
  const keys = Object.keys(sheet.positions).filter((key) => key !== 'unknown');
  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100">
      <h1 className="text-xl font-semibold">
        {sheet.name} &middot; {keys.length} manufacturer badges
      </h1>
      <table className="border-collapse text-sm">
        <thead className="sticky top-0 z-10 bg-slate-950 text-slate-300">
          <tr>
            <th colSpan={6} className="py-3 text-left font-normal">
              Current PNG &middot; Sourced SVG &middot; Monochrome SVG &nbsp; /
              &nbsp; PNG only indicates no matching vector.
            </th>
          </tr>
          <tr>
            <th scope="col" className="text-left">
              Manufacturer
            </th>
            {sizes.map((size) => (
              <th key={size} scope="col">
                {size} px
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => {
            const { x, y } = sheet.positions[key];
            const file = badgeName(key, sheet.name === 'LMU');
            const available =
              images.has(file + '.svg') && images.has(file + '-mono.svg');
            return (
              <tr key={key} className="border-b border-slate-700">
                <th scope="row" className="pr-4 text-left font-medium">
                  {labels[key] ?? key[0].toUpperCase() + key.slice(1)}
                  {!available && (
                    <span className="block text-xs text-amber-300">
                      PNG only
                    </span>
                  )}
                </th>
                {sizes.map((size) => (
                  <td key={size} className="p-1">
                    <div className="flex h-[74px] items-center justify-center gap-3 rounded bg-slate-800 px-3">
                      <span
                        title="Current PNG"
                        style={{
                          width: size,
                          height: size,
                          backgroundImage: `url("${sheet.url}")`,
                          backgroundSize: `${sheet.cols * size}px ${sheet.rows * size}px`,
                          backgroundPosition: `${-x * size}px ${-y * size}px`,
                        }}
                      />
                      {available &&
                        ['', '-mono'].map((suffix) => {
                          const url = images.get(file + suffix + '.svg');
                          const image = `url("${url}") center / contain no-repeat`;
                          return (
                            <span
                              key={suffix}
                              title={suffix ? 'Monochrome' : 'Colour'}
                              style={{
                                width: size,
                                height: size,
                                ...(suffix
                                  ? {
                                      backgroundColor: 'currentColor',
                                      mask: image,
                                    }
                                  : { background: image }),
                              }}
                            />
                          );
                        })}
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </main>
  );
}
export const Badges: StoryObj<typeof meta> = {
  render: () => <Comparison sheet={sheets[0]} />,
};
export const LeMansUltimate: StoryObj<typeof meta> = {
  render: () => <Comparison sheet={sheets[1]} />,
};
