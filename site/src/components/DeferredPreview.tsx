import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';

export function DeferredPreview({
  id,
  children,
  fallback,
}: {
  id?: string;
  children: ReactNode;
  fallback: ReactNode;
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
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '100px' }
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div id={id} ref={containerRef}>
      <Suspense fallback={fallback}>{visible ? children : fallback}</Suspense>
    </div>
  );
}
