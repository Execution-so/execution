/**
 * The edition seam for the entry chunk and the public pages, public. Split
 * from `edition.public.tsx` so the paid twin, `edition-shell.tsx`, keeps the
 * app blocks out of the bundle a public page loads. The publish job ships
 * this file as `client/src/edition-shell.tsx`.
 */
import type { ReactNode } from "react";
import type { PublicSite } from "./edition.public";

/** PostHog project key. The free edition sends nothing unless VITE_POSTHOG_KEY is set at build time. */
export const analyticsKey: string | undefined = import.meta.env.VITE_POSTHOG_KEY || undefined;

/** Null: no marketing site, so no waitlist, no Terms checkbox, no footer. */
export const publicSite: PublicSite | null = null;

/** Paid routes, mounted ahead of the free ones so a paid "/" or "/integrations" wins. */
export const editionRoutes: ReactNode = null;

/** The prompt `openUpgrade` opens, mounted once at the app root. */
export function UpgradePrompt(): ReactNode {
  return null;
}
