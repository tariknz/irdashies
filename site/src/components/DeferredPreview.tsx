import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';

export function DeferredPreview({
  id,
  children,
  fallback,
  threshold = 0,
}: {
  id?: string;
  children: ReactNode;
  fallback: ReactNode;
  threshold?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        // A short landscape viewport may never fit the requested fraction.
        if (
          entry.isIntersecting &&
          (entry.intersectionRatio >= threshold ||
            entry.boundingClientRect.height * threshold >= window.innerHeight)
        ) {
          setVisible(true);
          observer.disconnect();
        }
      },
      threshold ? { threshold: [0, threshold] } : { rootMargin: '150px' }
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [threshold]);

  return (
    <div id={id} ref={containerRef}>
      <Suspense fallback={fallback}>{visible ? children : fallback}</Suspense>
    </div>
  );
}
