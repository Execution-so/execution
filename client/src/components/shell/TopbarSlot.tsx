import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";

/**
 * Composition slot for the AppLayout topbar (D3). Pages declare what should
 * render in the topbar's left rail by composing `<TopbarSlot>` anywhere in
 * their tree:
 *
 *   <TopbarSlot>
 *     <Breadcrumb items={["Home", "Plans", plan.name]} />
 *   </TopbarSlot>
 *
 * AppLayout owns the portal target and re-mounts it via `key={location}` on
 * route change (E4 - keyed unmount eliminates dual-mount flicker during
 * Wouter route transitions). When no slot is mounted, AppLayout renders its
 * own `["Home", route-derived label]` fallback breadcrumb.
 *
 * Why this shape (vs. a context hook like useTopbarConfig({title}) ):
 *   - Composition slot lets pages declare topbar content next to the data
 *     it depends on, not in a useEffect that flickers on first render.
 *   - The portal target's `key={location}` guarantees a clean unmount
 *     before the new page mounts; no two consumers ever fight over the
 *     same target.
 */

type SlotContextValue = {
  target: HTMLElement | null;
  registerSlot: () => () => void;
  slotCount: number;
};

const TopbarSlotContext = createContext<SlotContextValue | null>(null);

export function TopbarSlotProvider({
  children,
  target,
}: {
  children: ReactNode;
  target: HTMLElement | null;
}) {
  const [slotCount, setSlotCount] = useState(0);
  const registerSlot = useCallback(() => {
    setSlotCount((n) => n + 1);
    return () => setSlotCount((n) => Math.max(0, n - 1));
  }, []);

  return (
    <TopbarSlotContext.Provider value={{ target, registerSlot, slotCount }}>
      {children}
    </TopbarSlotContext.Provider>
  );
}

/**
 * Returns the current slot context. Throws when called outside a provider so
 * mistakes surface loudly in tests instead of silently falling through.
 */
export function useTopbarSlotContext(): SlotContextValue {
  const ctx = useContext(TopbarSlotContext);
  if (!ctx) {
    throw new Error("TopbarSlot used outside of TopbarSlotProvider");
  }
  return ctx;
}

/**
 * Convenience for AppLayout: did any consumer currently mount a slot?
 * When false, AppLayout should render its default fallback breadcrumb.
 */
export function useTopbarSlotFilled(): boolean {
  return useTopbarSlotContext().slotCount > 0;
}

export function TopbarSlot({ children }: { children: ReactNode }) {
  const { target, registerSlot } = useTopbarSlotContext();

  // useLayoutEffect (vs useEffect) keeps the slotCount increment synchronous
  // with the commit phase so AppLayout's fallback render decision settles
  // before the browser paints - no fallback-flash between mounts (E4).
  useLayoutEffect(() => {
    return registerSlot();
  }, [registerSlot]);

  if (!target) return null;
  return createPortal(children, target);
}
