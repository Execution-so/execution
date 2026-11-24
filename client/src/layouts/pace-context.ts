/**
 * Opens the Pace chat from anywhere inside AppLayout. Its own module so a
 * component can call usePace without importing the app shell: edition.tsx
 * renders Pace components, and the shell imports edition.tsx.
 */
import { createContext, useContext } from "react";

interface PaceContextType {
  openChat: (initialMessage?: string) => void;
}

export const PaceContext = createContext<PaceContextType | undefined>(undefined);

export function usePace() {
  const context = useContext(PaceContext);
  if (!context) {
    throw new Error("usePace must be used within an AppLayout");
  }
  return context;
}
