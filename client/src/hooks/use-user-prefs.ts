import { useCallback, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";

export type UserPrefs = {
  tourCompletedAt: string | null;
  density: "compact" | "comfortable" | "spacious" | null;
  defaultView: string | null;
  timezone: string | null;
  lastVisitDismissedAt: string | null;
  notificationsNudgeDismissedAt: string | null;
  coachmarksSeen: Record<string, string | null>;
};

// Code-review M1 (Task 5): `satisfies` causes a compile error if a key here
// is misspelled OR if a key in UserPrefs is missing - keeps the hand-maintained
// list in lockstep with the type without adding runtime reflection.
const PREF_KEYS = [
  "tourCompletedAt",
  "density",
  "defaultView",
  "timezone",
  "lastVisitDismissedAt",
  "notificationsNudgeDismissedAt",
  "coachmarksSeen",
] as const satisfies ReadonlyArray<keyof UserPrefs>;

/**
 * Compose the visible prefs from the server-truth user record + a layer of
 * optimistic local overrides. Pure helper so it can be tested without React.
 */
export function mergePrefs(
  user: Partial<UserPrefs> | null | undefined,
  optimistic: Partial<UserPrefs>,
): UserPrefs {
  const base: UserPrefs = {
    tourCompletedAt: user?.tourCompletedAt ?? null,
    density: user?.density ?? null,
    defaultView: user?.defaultView ?? null,
    timezone: user?.timezone ?? null,
    lastVisitDismissedAt: user?.lastVisitDismissedAt ?? null,
    notificationsNudgeDismissedAt: user?.notificationsNudgeDismissedAt ?? null,
    coachmarksSeen: user?.coachmarksSeen ?? {},
  };
  for (const key of PREF_KEYS) {
    if (key in optimistic) {
      // Cast: optimistic[key] is the same union type as base[key]
      (base as Record<string, unknown>)[key] = optimistic[key] ?? null;
    }
  }
  return base;
}

/**
 * Read + write the v2 redesign user prefs.
 *
 * `setPref(key, value)` writes optimistically (so the UI updates the same
 * tick) and then fires PATCH /api/users/me/preferences. On server reject,
 * the optimistic value is reverted and a sonner toast surfaces the failure.
 */
export function useUserPrefs() {
  const { user, refreshUser } = useAuth();
  const [optimistic, setOptimistic] = useState<Partial<UserPrefs>>({});

  const mutation = useMutation({
    mutationFn: async (patch: Partial<UserPrefs>) => {
      const res = await apiRequest("PATCH", "/api/users/me/preferences", patch);
      return ((await res.json()) as { data: { user: { id: string } } }).data;
    },
  });

  const prefs = useMemo(() => mergePrefs(user as Partial<UserPrefs> | null, optimistic), [user, optimistic]);

  const setPref = useCallback(
    async <K extends keyof UserPrefs>(key: K, value: UserPrefs[K]) => {
      setOptimistic((prev) => ({ ...prev, [key]: value }));
      try {
        await mutation.mutateAsync({ [key]: value } as Partial<UserPrefs>);
        setOptimistic((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        await refreshUser();
      } catch (e) {
        setOptimistic((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        toast.error("Couldn't save preference");
        throw e;
      }
    },
    [mutation, refreshUser],
  );

  return { prefs, setPref, isPending: mutation.isPending };
}
