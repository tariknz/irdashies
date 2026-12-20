/** Largest file read at all; bigger files are refused before decoding. */
export const MAX_WHEEL_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Largest image decoded. Read from the PNG header before decoding, since a
 * small, highly compressed file can still decode to a huge image.
 */
export const MAX_WHEEL_SOURCE_DIMENSION = 4096;

/**
 * Longest side of the saved wheel. The wheel is drawn at widget size, so this
 * covers a large widget on a HiDPI screen and keeps the saved profile small.
 */
export const MAX_WHEEL_DIMENSION = 512;

export type WheelImageResult =
  | { ok: true; dataUrl: string; width: number; height: number }
  | { ok: false; error: string };

const fail = (error: string): WheelImageResult => ({ ok: false, error });
const UNREADABLE = 'This image could not be read.';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from a PNG's header (its first chunk, IHDR). */
export const readPngSize = async (file: Blob) => {
  const header = new Uint8Array(await file.slice(0, 24).arrayBuffer());
  if (header.length < 24) return undefined;
  if (PNG_SIGNATURE.some((byte, i) => header[i] !== byte)) return undefined;
  const ihdr = String.fromCharCode(...header.slice(12, 16));
  if (ihdr !== 'IHDR') return undefined;
  const view = new DataView(header.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * Checks an uploaded wheel image and turns it into a PNG data URL of at most
 * MAX_WHEEL_DIMENSION px. The file's own bytes are checked rather than its
 * name or type, so the picker and drag and drop (which skips the picker's
 * filter) get the same checks. On failure nothing is returned to save, so the
 * previous wheel stays.
 */
export const prepareWheelImage = async (
  file: File
): Promise<WheelImageResult> => {
  if (file.size > MAX_WHEEL_FILE_BYTES) {
    return fail('Choose an image smaller than 5 MB.');
  }
  let size: Awaited<ReturnType<typeof readPngSize>>;
  try {
    size = await readPngSize(file);
  } catch {
    return fail(UNREADABLE);
  }
  if (!size) return fail('Choose a PNG image.');
  if (!size.width || !size.height) return fail(UNREADABLE);
  if (
    size.width > MAX_WHEEL_SOURCE_DIMENSION ||
    size.height > MAX_WHEEL_SOURCE_DIMENSION
  ) {
    return fail(
      `Choose an image no larger than ${MAX_WHEEL_SOURCE_DIMENSION} x ${MAX_WHEEL_SOURCE_DIMENSION} px.`
    );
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
    if (!blob) return fail(UNREADABLE);
    return { ok: true, dataUrl: await blobToDataUrl(blob), ...target };
  } catch {
    // A failed read or encode still explains itself and keeps the old wheel.
    return fail(UNREADABLE);
  } finally {
    bitmap.close();
  }
};
