/**
 * jsdom has no matchMedia. setViewportWidth(w) sets window.innerWidth and
 * answers (min-width: Npx), (max-width: Npx) and their "and" combinations
 * from w; any other query is false. Listeners added through earlier mocks hear
 * a change, so a component that listens re-renders (wrap the call in act).
 */
type Listener = (e: { matches: boolean; media: string }) => void;
const listeners = new Map<Listener, string>();

function matches(query: string, width: number): boolean {
  return query.split(/\s+and\s+/).every((part) => {
    const m = part.match(/\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)/);
    if (!m) return false;
    return m[1] === "min" ? width >= Number(m[2]) : width <= Number(m[2]);
  });
}

export function setViewportWidth(w: number): void {
  Object.defineProperty(window, "innerWidth", { value: w, configurable: true, writable: true });
  window.matchMedia = (query: string) =>
    ({
      matches: matches(query, w),
      media: query,
      onchange: null,
      addEventListener: (_type: string, fn: Listener) => listeners.set(fn, query),
      removeEventListener: (_type: string, fn: Listener) => listeners.delete(fn),
      addListener: (fn: Listener) => listeners.set(fn, query),
      removeListener: (fn: Listener) => listeners.delete(fn),
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
  for (const [fn, query] of Array.from(listeners)) fn({ matches: matches(query, w), media: query });
}
