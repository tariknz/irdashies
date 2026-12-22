import { useEffect, useState } from 'react';
import { useDashboardBridge } from '@irdashies/context';
import { isWheelImageFilename } from '@irdashies/shared/wheelImage';
import { validateImageDataUrl } from '@irdashies/utils/imageDataUrl';

export function useWheelImage(
  filename: string | undefined
): string | undefined {
  const read = useDashboardBridge()?.getWheelImageAsDataUrl;
  const [image, setImage] = useState<{ filename: string; url: string }>();

  useEffect(() => {
    if (!isWheelImageFilename(filename) || !read) return;
    let cancelled = false;
    const load = async () => {
      const url = validateImageDataUrl(await read(filename));
      if (cancelled) return;
      if (!url?.startsWith('data:image/png;base64,')) {
        setImage(undefined);
        return;
      }
      const probe = new Image();
      probe.src = url;
      await probe.decode();
      if (!cancelled) setImage({ filename, url });
    };
    // Missing or undecodable assets leave the built-in wheel in place.
    void load().catch(() => {
      if (!cancelled) setImage(undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [filename, read]);

  return image && image.filename === filename ? image.url : undefined;
}
