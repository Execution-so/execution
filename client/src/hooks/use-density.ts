import { useUserPrefs } from "./use-user-prefs";
import { resolveDensity, type DensityTokens } from "@/lib/density-tokens";

export function useDensity(): DensityTokens {
  const { prefs } = useUserPrefs();
  return resolveDensity(prefs.density);
}
