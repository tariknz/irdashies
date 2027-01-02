import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  MAX_WHEEL_SOURCE_DIMENSION,
  prepareWheelImage,
} from '../../Input/InputSteer/wheelImageUpload';
import { isWheelImageFilename } from '@irdashies/shared/wheelImage';
import { useT } from '@irdashies/i18n';

interface WheelImageUploadProps {
  filename?: string;
  image?: string;
  saveImage?: (bytes: Uint8Array) => Promise<string>;
  onChange: (filename: string | undefined) => void;
}

/**
 * Upload box for the custom steering wheel. Files from the picker and from a
 * drop go through the same checks; a file that fails them leaves the current
 * wheel in place and shows why.
 */
export const WheelImageUpload = ({
  filename,
  image,
  saveImage,
  onChange,
}: WheelImageUploadProps) => {
  const t = useT('settings');
  const inputId = useId();
  const [error, setError] = useState('');
  const readVersion = useRef(0);
  // Leaving the page drops an upload still in progress: its result would
  // otherwise land after a newer choice made once the page is open again.
  useLayoutEffect(() => {
    const version = readVersion;
    return () => {
      version.current += 1;
    };
  }, []);

  const selectImage = async (file: File | undefined) => {
    if (!file) return;
    const version = ++readVersion.current;
    const result = await prepareWheelImage(file);
    if (version !== readVersion.current) return;
    if (!result.ok) {
      setError(t(result.error, { max: MAX_WHEEL_SOURCE_DIMENSION }));
      return;
    }
    let saved: string | undefined;
    try {
      saved = await saveImage?.(result.bytes);
    } catch {
      // Keep the current wheel if storage fails.
    }
    if (version !== readVersion.current) return;
    if (!isWheelImageFilename(saved)) {
      setError(t('wheelImage.saveError'));
      return;
    }
    setError('');
    onChange(saved);
  };

  return (
    <div className="space-y-2">
      <div className="text-slate-300">{t('wheelImage.title')}</div>
      <div
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void selectImage(event.dataTransfer.files[0]);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        className="w-full border-2 border-dashed border-settings-boundary rounded-lg p-4 text-center cursor-pointer hover:border-slate-500 focus-within:outline-2 focus-within:outline-accent-300 transition-colors"
      >
        <input
          type="file"
          accept="image/png,image/webp,.png,.webp"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void selectImage(file);
          }}
          aria-label={t('wheelImage.input.ariaLabel')}
          className="sr-only"
          id={inputId}
        />
        <label htmlFor={inputId} className="block cursor-pointer">
          {image ? (
            <div className="text-slate-300">
              <img
                src={image}
                alt={t('wheelImage.preview.alt')}
                className="max-h-24 mx-auto mb-2"
              />
              <p className="text-sm">{t('wheelImage.replace')}</p>
            </div>
          ) : (
            <div className="text-slate-400">
              <p className="mb-1">{t('wheelImage.drop')}</p>
              <p className="text-sm">{t('wheelImage.dropHint')}</p>
            </div>
          )}
        </label>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      {filename && (
        <button
          type="button"
          onClick={() => {
            readVersion.current += 1;
            setError('');
            onChange(undefined);
          }}
          className="settings-button"
        >
          {t('wheelImage.remove')}
        </button>
      )}
    </div>
  );
};
