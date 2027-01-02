export const MAX_WHEEL_DIMENSION = 512;
// A 512 × 512 RGBA PNG has about 1 MiB of pixels before encoding.
export const MAX_WHEEL_ASSET_BYTES = 1280 * 1024;

export const isWheelImageFilename = (value: unknown): value is string =>
  typeof value === 'string' && /^steering-wheel-[a-f0-9]{64}\.png$/.test(value);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function readPngHeader(bytes: Uint8Array) {
  if (bytes.length < 24) return;
  if (PNG_SIGNATURE.some((byte, i) => bytes[i] !== byte)) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
