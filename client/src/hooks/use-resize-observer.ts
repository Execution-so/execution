import { useEffect, useRef, useState } from "react";

/**
 * rAF-debounced ResizeObserver hook.
 *
 * Returns a [ref, { width, height }] tuple. Attach the ref to any DOM element;
 * the hook reports the element's content-rect dimensions, updated on every
 * resize and debounced through a requestAnimationFrame to prevent
 * over-triggering during animated resizes.
 *
 * Used by RoadmapDependencyLayer (Task 5F) to measure the scroll container
 * so it can size its overlay SVG canvas to match.
 */
export function useResizeObserver<T extends HTMLElement = HTMLDivElement>(): [
  React.RefObject<T | null>,
  { width: number; height: number },
] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const observer = new ResizeObserver((entries) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rect = entries[0]?.contentRect;
        if (rect) setSize({ width: rect.width, height: rect.height });
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return [ref, size];
}
