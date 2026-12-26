// Stage artwork for review before copying selected pairs to src/frontend/assets/img/manufacturers.
import { mkdir, writeFile } from 'node:fs/promises';

const vehicles =
  'https://raw.githubusercontent.com/vehiclespecs/brand-logos/3f0929e70e0a9a2a502063edc4b3e5c0146cba74/';
const icons = 'https://cdn.jsdelivr.net/npm/simple-icons@16.41.0/icons/';
const output = new URL('./preview/sourced/', import.meta.url);
await mkdir(output, { recursive: true });

async function readSvg(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ' returned ' + response.status);
  const svg = await response.text();
  if (
    !svg.startsWith('<svg ') ||
    !svg.includes('viewBox=') ||
    /<(image|script|foreignObject)|\bhref=/i.test(svg)
  ) {
    throw new Error('Unexpected SVG from ' + url);
  }
  return svg.replace(/^<svg[^>]*>/, (tag) =>
    tag.replace(/ (width|height)="[\d.]+"/g, '')
  );
}

const svg = (body) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
  body +
  '</svg>';
const mask = (body) =>
  svg(
    '<mask id="m">' +
      body +
      '</mask><path fill="white" mask="url(#m)" d="M0 0H100V100H0Z"/>'
  );
const generated = new Set();
async function save(key, color, mono) {
  generated.add(key);
  await writeFile(new URL(key + '.svg', output), color);
  await writeFile(new URL(key + '-mono.svg', output), mono);
}

const names = [
  'aston-martin',
  'audi',
  'bmw',
  'ferrari',
  'lamborghini',
  'mclaren',
  'mercedes-benz',
  'porsche',
];
for (const name of names) {
  const key = name.replace('-benz', '').replace('-', '');
  let color = await readSvg(
    key === 'lamborghini'
      ? 'https://upload.wikimedia.org/wikipedia/en/d/df/Lamborghini_Logo.svg'
      : vehicles + name + '-logo.svg'
  );
  let mono =
    key === 'mercedes' || key === 'mclaren'
      ? color
      : await readSvg(icons + key + '.svg');
  // Remove the white page behind the crest. Use light strokes on dark overlays.
  if (key === 'porsche') color = color.replace(/<path fill="#fff"[^>]+\/>/, '');
  if (key === 'audi' || key === 'astonmartin')
    color = color.replace('<svg ', '<svg fill="#fff" ');
  // Keep the standalone speedmark used in the overlays.
  if (key === 'mclaren') {
    const path = color.match(/<path d="([^"]+)"/)?.[1];
    if (!path) throw new Error('McLaren speedmark missing');
    mono =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="94 0 34 18"><path d="' +
      path +
      '"/></svg>';
    color = mono.replace('<path ', '<path fill="#ff8000" ');
  }
  if (key === 'mercedes') await save('mercedesamg', color, mono);
  if (key === 'mclaren') await save('lmu-mclaren', color, mono);
  await save(key, color, mono);
}

// Chevrolet supplies the full gold and chrome bowtie for its navigation.
await save(
  'chevrolet',
  await readSvg(
    'https://www.chevrolet.com/content/dam/chevrolet/na/us/english/portable-nav/chevrolet-bowtie-120.svg'
  ),
  await readSvg(icons + 'chevrolet.svg')
);

// Ford's navigation oval uses #00095b. Subaru's C&B.I. Manual p. 23
// specifies RGB 0, 32, 91 for digital use with a white reverse mark.
const tints = {
  acura: '#fff',
  cadillac: '#fff',
  ford: '#00095b',
  honda: '#fff',
  hyundai: '#fff',
  mazda: '#fff',
  nissan: '#fff',
  peugeot: '#fff',
  renault: '#fff',
  subaru: '#fff',
  toyota: '#fff',
  vw: '#fff',
};
for (const [key, tint] of Object.entries(tints)) {
  const mono = await readSvg(
    icons + (key === 'vw' ? 'volkswagen' : key) + '.svg'
  );
  let color = mono.replace('<svg ', '<svg fill="' + tint + '" ');
  if (key === 'ford' || key === 'subaru') {
    color = color.replace(
      '<path ',
      '<ellipse cx="12" cy="12" rx="11.7" ry="' +
        (key === 'ford' ? 4.4 : 6.8) +
        '" fill="' +
        (key === 'ford' ? 'white' : '#00205b') +
        '"/><path '
    );
  }
  await save(key, color, mono);
}

// Preserve the original aspect ratios of the two horizontally compressed badges.
for (const name of [
  'alpine',
  'genesis',
  'caterham',
  'ginetta',
  'lotus',
  'ram',
]) {
  let color = await readSvg(vehicles + name + '-logo.svg');
  if (name === 'alpine')
    color = color
      .replace('-19.957 -17.7 172.965 106.2', '0 0 133 71')
      .replace('#006fba', '#fff');
  if (name === 'genesis')
    color = color
      .replace('929.91 325.69', '929.91 204')
      .replace('<svg ', '<svg fill="#fff" ');
  if (name === 'caterham' || name === 'ginetta')
    color = color.replace('0 0 2160 2160', '472 0 1216 2160');
  if (name === 'lotus') color = color.replace(/<path fill="#fff"[^>]+\/>/, '');
  let mono = color;
  if (['caterham', 'ginetta', 'lotus', 'ram'].includes(name)) {
    const light =
      name === 'lotus'
        ? ['#e6bf3e', '#d0d1d3']
        : name === 'ginetta'
          ? ['#f69a0d', '#f9a412']
          : name === 'ram'
            ? ['#fff']
            : ['#f9bd0b'];
    mono = mask(
      color
        .replace('<svg ', '<svg width="100" height="100" ')
        .replace(/fill="(#[a-f0-9]+)"/g, (_, hex) =>
          light.includes(hex) ? 'fill="white"' : 'fill="black"'
        )
    );
  }
  await save(name === 'ram' ? 'dodgeram' : name, color, mono);
}

// Crop the driver from the 2021 iRacing lockup (en.wikipedia.org/wiki/File:IRacing_Logo,_2021.svg).
const racing = await readSvg(
  'https://upload.wikimedia.org/wikipedia/en/a/aa/IRacing_Logo%2C_2021.svg'
);
const driver = racing.replace('655.43 121.18', '155 121.18');
await save(
  'iracing',
  driver,
  driver.replace('</style>', '.cls-2,.cls-3{display:none}</style>')
);

console.log(
  'Generated ' + generated.size + ' SVG pairs including simulator variants.'
);
