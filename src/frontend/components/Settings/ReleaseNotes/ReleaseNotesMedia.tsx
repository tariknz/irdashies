import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { defaultSchema, type Options } from 'rehype-sanitize';
import { useT } from '@irdashies/i18n';

/** Keep the normal Markdown schema, plus the small media subset GitHub emits. */
export const releaseNotesSchema: Options = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'video', 'source'],
  attributes: {
    ...defaultSchema.attributes,
    // Deliberately omit autoplay, loop, style, handlers and arbitrary attributes.
    video: ['src', 'poster'],
    source: ['src', 'type'],
    img: ['src', 'alt', 'title', 'width', 'height'],
  },
  protocols: { ...defaultSchema.protocols, src: ['https'], poster: ['https'] },
};

export function releaseMediaUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port)
      return null;
    const attachment =
      url.hostname === 'github.com' &&
      /^\/user-attachments\/assets\/[a-f0-9-]{36}$/i.test(url.pathname);
    const userImage = url.hostname === 'user-images.githubusercontent.com';
    const repoImage =
      url.hostname === 'raw.githubusercontent.com' &&
      url.pathname.startsWith('/tariknz/irdashies/');
    return attachment || userImage || repoImage ? url.href : null;
  } catch {
    return null;
  }
}

const insideLink = createContext(false);
export const ReleaseNotesLink = ({
  children,
  href,
}: {
  children: ReactNode;
  href?: string;
}) =>
  href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      <insideLink.Provider value>{children}</insideLink.Provider>
    </a>
  ) : (
    <span>{children}</span>
  );

export interface ReleaseNotesMediaProps {
  src: string;
  alt?: string;
  kind: 'image' | 'video' | 'attachment';
  poster?: string;
  sources?: { src: string; type?: string }[];
}

export const ReleaseNotesMedia = ({
  src,
  alt,
  kind,
  poster,
  sources = [],
}: ReleaseNotesMediaProps) => {
  const t = useT('settings');
  const linked = useContext(insideLink);
  const safeSrc = releaseMediaUrl(src);
  const safeSources = sources.filter((source) => releaseMediaUrl(source.src));
  const [failed, setFailed] = useState(false);
  const [tryImage, setTryImage] = useState(false);
  const failVideo = () =>
    kind === 'attachment' ? setTryImage(true) : setFailed(true);
  if (!safeSrc) return alt ? <span>{alt}</span> : null;
  const image = kind === 'image' || tryImage;
  const label = image
    ? t('releaseNotes.media.openImage')
    : kind === 'video'
      ? t('releaseNotes.media.openVideo')
      : t('releaseNotes.media.openAttachment');
  return (
    <span className="my-3 block max-w-full">
      {failed ? (
        <span
          role="status"
          className="block rounded bg-slate-900/50 p-3 text-slate-400"
        >
          {t('releaseNotes.media.loadError')}
        </span>
      ) : image ? (
        <img
          src={safeSrc}
          alt={alt || t('releaseNotes.media.releaseScreenshot')}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="block h-auto max-h-[28rem] max-w-full rounded object-contain"
        />
      ) : (
        <video
          controls
          preload="metadata"
          playsInline
          poster={releaseMediaUrl(poster) ?? undefined}
          src={safeSources.length ? undefined : safeSrc}
          aria-label={alt || t('releaseNotes.media.releaseVideo.ariaLabel')}
          onError={failVideo}
          className="block max-h-[28rem] w-full rounded bg-slate-950 object-contain"
        >
          {safeSources.map((source, index) => (
            <source
              key={source.src}
              src={source.src}
              type={source.type}
              onError={index === safeSources.length - 1 ? failVideo : undefined}
            />
          ))}
          {t('releaseNotes.media.unsupportedVideo')}
        </video>
      )}
      {!linked && (
        <a
          href={safeSrc}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-block text-xs text-accent-300 underline"
        >
          {label}
        </a>
      )}
    </span>
  );
};
