import { describe, expect, it } from 'vitest';
import { readWebpHeader } from './wheelImage';

const riffHeader = (chunk: 'VP8X' | 'VP8 ' | 'VP8L', length = 30) => {
  const bytes = new Uint8Array(length);
  bytes.set([0x52, 0x49, 0x46, 0x46]);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set(
    Array.from(chunk).map((char) => char.charCodeAt(0)),
    12
  );
  return bytes;
};

describe('readWebpHeader', () => {
  it('reads VP8 lossy dimensions and masks the 14-bit fields', () => {
    const bytes = new Uint8Array(30);
    bytes.set([0x52, 0x49, 0x46, 0x46]);
    bytes.set([0x57, 0x45, 0x42, 0x50], 8);
    bytes.set([0x56, 0x50, 0x38, 0x20], 12);
    // Payload begins after the RIFF size and chunk header: frame tag at 20,
    // start code at 23, dimensions at 26.
    bytes.set([0x9d, 0x01, 0x2a], 23);
    bytes.set([0xff, 0x3f, 0xfe, 0x3f], 26);

    expect(readWebpHeader(bytes)).toEqual({ width: 16383, height: 16382 });
  });

  it('reads VP8 lossless dimensions', () => {
    const bytes = new Uint8Array(25);
    bytes.set([0x52, 0x49, 0x46, 0x46]);
    bytes.set([0x57, 0x45, 0x42, 0x50], 8);
    bytes.set([0x56, 0x50, 0x38, 0x4c], 12);
    bytes[20] = 0x2f;
    bytes.set([0x2f, 0x00, 0x00, 0x00], 21);

    expect(readWebpHeader(bytes)).toEqual({ width: 48, height: 1 });
  });

  it('returns nothing for a truncated VP8 chunk', () => {
    expect(readWebpHeader(riffHeader('VP8 ', 29))).toBeUndefined();
  });

  it('returns nothing for a truncated VP8L chunk', () => {
    expect(readWebpHeader(riffHeader('VP8L', 24))).toBeUndefined();
  });
});
