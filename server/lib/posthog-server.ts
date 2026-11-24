import { PostHog } from "posthog-node";

const client = process.env.POSTHOG_API_KEY
  ? new PostHog(process.env.POSTHOG_API_KEY, { host: process.env.POSTHOG_HOST ?? "https://eu.i.posthog.com" })
  : null;

export const posthogServer = {
  /** False when POSTHOG_API_KEY is unset: capture() then drops the event. */
  enabled: client !== null,
  capture(event: { distinctId: string; event: string; properties?: Record<string, unknown> }) {
    client?.capture(event);
  },
};
