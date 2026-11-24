import * as React from "react";
import type { ReactNode } from "react";

/**
 * Shared factory body for per-test `vi.mock("framer-motion", ...)` calls.
 *
 * Why this exists: jsdom can't drive AnimatePresence's exit animations, and
 * motion.* would leak framer-only props onto the DOM. Both are stripped here.
 *
 * Hoisted into Task 5 of the C closure pass (was duplicated verbatim across
 * TeamsPanel / TeamMembersPanel / NotificationsPanel tests).
 *
 * Usage:
 *   vi.mock("framer-motion", async (importOriginal) => {
 *     const { buildFramerMotionMock } = await import("@/test/framer-motion-mock");
 *     return buildFramerMotionMock(await importOriginal());
 *   });
 */
export function buildFramerMotionMock<T extends Record<string, unknown>>(actual: T): T {
  return {
    ...actual,
    AnimatePresence: ({ children }: { children: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    motion: new Proxy({} as Record<string, unknown>, {
      get: (_t, tag: string) => {
        return ({
          children,
          layout: _layout,
          initial: _initial,
          animate: _animate,
          exit: _exit,
          transition: _transition,
          ...rest
        }: Record<string, unknown> & { children?: ReactNode }) => {
          // Discard framer-motion-only props so they don't leak onto the DOM.
          void _layout;
          void _initial;
          void _animate;
          void _exit;
          void _transition;
          return React.createElement(tag, rest, children);
        };
      },
    }),
  } as T;
}
