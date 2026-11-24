/**
 * Cross-surface UI strings - buttons, statuses, error/success toasts. Anything
 * that appears on more than one surface lives here so the wording stays
 * consistent across the redesign.
 */
import { BRAND } from "@shared/brand";

export const commonCopy = {
  errors: {
    saveFailed: "Couldn't save. Try again?",
    loadFailed: "Couldn't load this. Retry?",
    networkOffline: "You're offline. Reconnect to save.",
  },
  success: {
    saved: "Saved.",
    copied: "Copied to clipboard.",
  },
  buttons: {
    save: "Save",
    cancel: "Cancel",
    retry: "Retry",
    delete: "Delete",
    confirm: "Confirm",
    learnMore: "Learn more",
    close: "Close",
    new: "New",
  },
  attention: {
    sectionLabel: "Needs your attention",
  },
  loading: {
    pace: "Pace is thinking…",
  },
  emptyFiltered: (query: string) => `No results match \`${query}\`. Clear filters to see all.`,
  pace: {
    say: "PACE SAYS",
    // No AI key on the server and none on the workspace. Not an outage: asking again changes nothing.
    notConfigured:
      "Pace has no working AI key yet. A workspace admin can add one in Settings, under AI usage. On a self-hosted server it can also be set for everyone in the .env file.",
  },
  brand: {
    appName: BRAND.name,
    tagline: "The closed loop between goals and outcomes.",
  },
} as const;
