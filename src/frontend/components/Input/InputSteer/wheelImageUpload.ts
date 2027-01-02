import {
  MAX_WHEEL_ASSET_BYTES,
  MAX_WHEEL_DIMENSION,
  readPngHeader,
  readWebpHeader,
} from '@irdashies/shared/wheelImage';

/** Largest file read at all; bigger files are refused before decoding. */
export const MAX_WHEEL_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Largest image decoded. Read from the PNG header before decoding, since a
 * small, highly compressed file can still decode to a huge image.
 */
export const MAX_WHEEL_SOURCE_DIMENSION = 4096;

export type WheelImageResult =
  | { ok: true; bytes: Uint8Array; width: number; height: number }
  /** `error` is a key of the settings translation file. */
  | { ok: false; error: string };

const fail = (error: string): WheelImageResult => ({ ok: false, error });
const UNREADABLE = 'wheelImage.error.unreadable';

/** Width and height from a PNG's header (its first chunk, IHDR). */
export const readPngSize = async (file: Blob) =>
  readPngHeader(new Uint8Array(await file.slice(0, 24).arrayBuffer()));

/**
 * Checks an uploaded wheel image and encodes a new PNG of at most
 * MAX_WHEEL_DIMENSION px. The file's own bytes are checked rather than its
 * name or type, so the picker and drag and drop (which skips the picker's
 * filter) get the same checks. On failure nothing is returned to save, so the
 * previous wheel stays.
 */
export const prepareWheelImage = async (
  file: File
): Promise<WheelImageResult> => {
  if (file.size > MAX_WHEEL_FILE_BYTES) {
    return fail('wheelImage.error.tooManyBytes');
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.slice(0, 30).arrayBuffer());
  } catch {
    return fail(UNREADABLE);
  }
  const size = readPngHeader(bytes) ?? readWebpHeader(bytes);
  if (!size) return fail('wheelImage.error.notPng');
  if (
    size.width > MAX_WHEEL_SOURCE_DIMENSION ||
    size.height > MAX_WHEEL_SOURCE_DIMENSION
  ) {
    return fail('wheelImage.error.tooManyPixels');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return fail(UNREADABLE);
  }

  try {
    const scale = Math.min(
      1,
      MAX_WHEEL_DIMENSION / bitmap.width,
      MAX_WHEEL_DIMENSION / bitmap.height
    );
    const target = {
      width: Math.max(1, Math.round(bitmap.width * scale)),
      height: Math.max(1, Math.round(bitmap.height * scale)),
    };

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext('2d');
    if (!context) return fail(UNREADABLE);
    context.drawImage(bitmap, 0, 0, target.width, target.height);

    // PNG keeps the transparency a wheel needs around its rim.
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png')
    );
    if (!blob || blob.size > MAX_WHEEL_ASSET_BYTES) return fail(UNREADABLE);
    return {
      ok: true,
      bytes: new Uint8Array(await blob.arrayBuffer()),
      ...target,
    };
  } catch {
    // A failed read or encode still explains itself and keeps the old wheel.
    return fail(UNREADABLE);
  } finally {
    bitmap.close();
  }
};
