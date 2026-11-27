import { type RefObject, useEffect, useRef, useState } from 'react';

export interface UseInViewOptions {
  /** Fraction of the element that must be visible. */
  threshold?: number;
  /** Margin around the viewport, e.g. '0px 0px -10% 0px' to trigger a little early. */
  rootMargin?: string;
}

/**
 * Reports once when an element first scrolls into view (for reveal-on-scroll effects).
 * Without IntersectionObserver support (old browsers, jsdom) it reports visible immediately,
 * so content is never left hidden.
 */
export function useInView<T extends Element>({
  threshold = 0.15,
  rootMargin = '0px 0px -10% 0px',
}: UseInViewOptions = {}): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    const element = ref.current;
    if (inView || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold, rootMargin },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [inView, threshold, rootMargin]);

  return [ref, inView];
}
