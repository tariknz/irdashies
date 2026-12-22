import { useId, useLayoutEffect, useRef, useState } from 'react';
import { prepareWheelImage } from '../../Input/InputSteer/wheelImageUpload';
import { isWheelImageFilename } from '@irdashies/shared/wheelImage';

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
      setError(result.error);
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
      setError('This wheel image could not be saved.');
      return;
    }
    setError('');
    onChange(saved);
  };

  return (
    <div className="space-y-2">
      <div className="text-slate-300">Wheel Image</div>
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
          accept="image/png"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            void selectImage(file);
          }}
          aria-label="Wheel image"
          className="sr-only"
          id={inputId}
        />
        <label htmlFor={inputId} className="block cursor-pointer">
          {image ? (
            <div className="text-slate-300">
              <img
                src={image}
                alt="Wheel preview"
                className="max-h-24 mx-auto mb-2"
              />
              <p className="text-sm">Click or drag to replace image</p>
            </div>
          ) : (
            <div className="text-slate-400">
              <p className="mb-1">Drag and drop your wheel PNG here</p>
              <p className="text-sm">
                or click to select one (a transparent background looks best)
              </p>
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
          Remove image
        </button>
      )}
    </div>
  );
};
