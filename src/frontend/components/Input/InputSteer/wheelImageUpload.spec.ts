import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_WHEEL_DIMENSION } from '@irdashies/shared/wheelImage';
import {
  MAX_WHEEL_FILE_BYTES,
  prepareWheelImage,
  readPngSize,
} from './wheelImageUpload';

/** A file that starts with a PNG header claiming the given size. */
const pngFile = (width: number, height: number) => {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([bytes], 'wheel.png', { type: 'image/png' });
};

// jsdom has no image decoding or canvas, so both are stubbed: the decoder
// reports the header's size, and the canvas records what it was asked to draw.
const drawImage = vi.fn();
const decode = vi.fn(async (file: Blob) => {
  const size = await readPngSize(file);
  return { ...size, close: vi.fn() };
});

beforeEach(() => {
  decode.mockReset();
  decode.mockImplementation(async (file: Blob) => {
    const size = await readPngSize(file);
    return { ...size, close: vi.fn() };
  });
  vi.stubGlobal('createImageBitmap', decode);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback
  ) {
    callback(new Blob([`${this.width}x${this.height}`], { type: 'image/png' }));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  drawImage.mockClear();
  decode.mockClear();
});

describe('prepareWheelImage', () => {
  it('encodes a small wheel at its own size', async () => {
    const result = await prepareWheelImage(pngFile(200, 150));
    expect(result).toMatchObject({ ok: true, width: 200, height: 150 });
    if (!result.ok) return;
    expect(new TextDecoder().decode(result.bytes)).toBe('200x150');
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 200, 150);
  });

  it('shrinks a large wheel to the saved maximum, keeping its shape', async () => {
    const result = await prepareWheelImage(pngFile(2000, 1000));
    expect(result).toMatchObject({
      ok: true,
      width: MAX_WHEEL_DIMENSION,
      height: MAX_WHEEL_DIMENSION / 2,
    });
    expect(drawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      MAX_WHEEL_DIMENSION,
      MAX_WHEEL_DIMENSION / 2
    );
  });

  it('rejects a WebP wider than the source limit before decoding', async () => {
    const bytes = new Uint8Array(30);
    bytes.set([0x52, 0x49, 0x46, 0x46]);
    bytes.set([0x57, 0x45, 0x42, 0x50], 8);
    bytes.set([0x56, 0x50, 0x38, 0x58], 12);
    bytes.set([0x00, 0x00, 0xff, 0x0f, 0x00, 0x00], 24);

    const webp = new File([bytes], 'wheel.PNG', { type: 'image/png' });
    expect(await prepareWheelImage(webp)).toEqual({
      ok: false,
      error: 'wheelImage.error.tooManyPixels',
    });
    expect(decode).not.toHaveBeenCalled();
  });

  it('accepts a misnamed WebP file and normalizes it to PNG', async () => {
    decode.mockResolvedValueOnce({
      width: 200,
      height: 150,
      close: vi.fn(),
    });
    const bytes = new Uint8Array(30);
    bytes.set([0x52, 0x49, 0x46, 0x46]);
    bytes.set([0x57, 0x45, 0x42, 0x50], 8);
    bytes.set([0x56, 0x50, 0x38, 0x58], 12);
    bytes.set([0xc7, 0x00, 0x00, 0x95, 0x00, 0x00], 24);
    const webpNamedPng = new File([bytes], 'wheel.PNG', {
      type: 'image/png',
    });

    const result = await prepareWheelImage(webpNamedPng);

    expect(result).toMatchObject({ ok: true, width: 200, height: 150 });
    expect(decode).toHaveBeenCalledWith(webpNamedPng);
  });

  it('checks the bytes, not the name or type: a JPEG named .png is refused', async () => {
    const jpeg = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, ...Array(40)])],
      'wheel.png',
      {
        type: 'image/png',
      }
    );
    expect(await prepareWheelImage(jpeg)).toEqual({
      ok: false,
      error: 'wheelImage.error.notPng',
    });
    expect(decode).not.toHaveBeenCalled();
  });

  it('refuses an image too large to decode, from its header alone', async () => {
    expect(await prepareWheelImage(pngFile(5000, 100))).toEqual({
      ok: false,
      error: 'wheelImage.error.tooManyPixels',
    });
    expect(decode).not.toHaveBeenCalled();
  });

  it('refuses a PNG that cannot be decoded', async () => {
    decode.mockRejectedValueOnce(new Error('broken'));
    expect(await prepareWheelImage(pngFile(100, 100))).toEqual({
      ok: false,
      error: 'wheelImage.error.unreadable',
    });
  });

  it('refuses a file over 5 MB without reading it', async () => {
    const big = new File([new Uint8Array(MAX_WHEEL_FILE_BYTES + 1)], 'w.png', {
      type: 'image/png',
    });
    expect(await prepareWheelImage(big)).toEqual({
      ok: false,
      error: 'wheelImage.error.tooManyBytes',
    });
    expect(decode).not.toHaveBeenCalled();
  });
});

describe('readPngSize', () => {
  it('reads width and height from the header', async () => {
    expect(await readPngSize(pngFile(640, 480))).toEqual({
      width: 640,
      height: 480,
    });
  });

  it('returns nothing for a file that is not a PNG', async () => {
    expect(
      await readPngSize(new Blob(['GIF89a not a png at all......']))
    ).toBeUndefined();
  });
});

describe('prepareWheelImage when reading fails', () => {
  it('explains a file that cannot be read, rather than failing silently', async () => {
    const unreadable = pngFile(200, 150);
    vi.spyOn(unreadable, 'slice').mockReturnValue({
      arrayBuffer: () => Promise.reject(new Error('read failed')),
    } as unknown as Blob);
    expect(await prepareWheelImage(unreadable)).toEqual({
      ok: false,
      error: 'wheelImage.error.unreadable',
    });
  });

  it('explains an image that cannot be saved, and still frees it', async () => {
    const close = vi.fn();
    decode.mockResolvedValueOnce({ width: 200, height: 150, close });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      (callback) => callback(null)
    );
    expect(await prepareWheelImage(pngFile(200, 150))).toEqual({
      ok: false,
      error: 'wheelImage.error.unreadable',
    });
    expect(close).toHaveBeenCalled();
  });
});
