import { app } from 'electron';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isUint8Array } from 'node:util/types';
import {
  isWheelImageFilename,
  MAX_WHEEL_ASSET_BYTES,
  MAX_WHEEL_DIMENSION,
  readPngHeader,
} from '@irdashies/shared/wheelImage';
import { publishImageAsset } from './publishImageAsset';

const assetDirectory = () =>
  resolve(app.getPath('userData'), 'steering-wheels');

const legacyAssetDirectory = () =>
  resolve(app.getPath('userData'), 'frontend', 'assets', 'img');

/** Move images saved by earlier PR builds out of the shared image directory. */
export async function migrateLegacyWheelImages(): Promise<void> {
  const previous = legacyAssetDirectory();
  const entries = await readdir(previous, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  );
  const wheels = entries.filter(
    (entry) => entry.isFile() && isWheelImageFilename(entry.name)
  );
  if (!wheels.length) return;

  const directory = assetDirectory();
  await mkdir(directory, { recursive: true });
  const moves = await Promise.allSettled(
    wheels.map(({ name }) =>
      rename(resolve(previous, name), resolve(directory, name))
    )
  );
  if (moves.some((move) => move.status === 'rejected')) {
    throw new Error('Could not move all steering wheel images.');
  }
}

const hasValidDimensions = (bytes: Uint8Array) => {
  if (bytes.byteLength > MAX_WHEEL_ASSET_BYTES) return false;
  const size = readPngHeader(bytes);
  return (
    !!size &&
    size.width > 0 &&
    size.height > 0 &&
    size.width <= MAX_WHEEL_DIMENSION &&
    size.height <= MAX_WHEEL_DIMENSION
  );
};

const filenameFor = (bytes: Uint8Array) =>
  `steering-wheel-${createHash('sha256').update(bytes).digest('hex')}.png`;

export async function saveWheelImage(bytes: unknown): Promise<string> {
  if (!isUint8Array(bytes) || !hasValidDimensions(bytes)) {
    throw new Error('Invalid steering wheel PNG.');
  }

  const directory = assetDirectory();
  const filename = filenameFor(bytes);
  await mkdir(directory, { recursive: true });
  await publishImageAsset(resolve(directory, filename), bytes);
  return filename;
}

export async function getWheelImageAsDataUrl(
  filename: unknown
): Promise<string | null> {
  if (!isWheelImageFilename(filename)) return null;
  const path = resolve(assetDirectory(), filename);
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.size > MAX_WHEEL_ASSET_BYTES) return null;
    const bytes = await readFile(path);
    if (!hasValidDimensions(bytes) || filenameFor(bytes) !== filename)
      return null;
    return `data:image/png;base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}
