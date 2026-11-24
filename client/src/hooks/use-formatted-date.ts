import { useCallback } from "react";
import { useUserPrefs } from "./use-user-prefs";
import { formatInUserTz } from "@/lib/format-date";

export function useFormattedDate() {
  const { prefs } = useUserPrefs();
  return useCallback(
    (date: Date | string, fmt: string) => formatInUserTz(date, fmt, prefs.timezone),
    [prefs.timezone],
  );
}
