import { useEffect, useState } from 'react';
import { useDashboardBridge } from '@irdashies/context';
import { isWheelImageFilename } from '@irdashies/shared/wheelImage';
import { validateImageDataUrl } from '@irdashies/utils/imageDataUrl';

export function useWheelImage(
  filename: string | undefined
): string | undefined {
  const bridge = useDashboardBridge();
  const read = bridge?.getWheelImageAsDataUrl;
  const onConnectionOpened = bridge?.onConnectionOpened;
  const [image, setImage] = useState<{ filename: string; url: string }>();

  useEffect(() => {
    if (!isWheelImageFilename(filename) || !read) return;
    let request = 0;
    const load = async () => {
      const current = ++request;
      try {
        const url = validateImageDataUrl(await read(filename));
        if (current !== request) return;
        if (!url?.startsWith('data:image/png;base64,')) {
          setImage(undefined);
          return;
        }
        const probe = new Image();
        probe.src = url;
        await probe.decode();
        if (current === request) setImage({ filename, url });
      } catch {
        // Missing or undecodable assets leave the built-in wheel in place.
        if (current === request) setImage(undefined);
      }
    };
    const unsubscribe = onConnectionOpened?.(() => void load());
    void load();
    return () => {
      request += 1;
      unsubscribe?.();
    };
  }, [filename, read, onConnectionOpened]);

  return image && image.filename === filename ? image.url : undefined;
}
