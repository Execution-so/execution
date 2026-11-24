import helmet from "helmet";

/**
 * App-wide security headers (helmet).
 *
 * CSP is disabled because the SPA bundles inline-style assets from Vite/Tailwind
 * and embeds Spline 3D scenes — a strict default CSP would break the landing
 * page. Revisit when we lock down CSP intentionally.
 *
 * Cross-Origin-Opener-Policy MUST be `same-origin-allow-popups`, NOT helmet's
 * `same-origin` default. Native integration OAuth (jira/linear/clickup/slack)
 * opens a popup that navigates cross-origin (to the provider) and back, then
 * notifies the opener via `window.opener.postMessage('integration-connected')`
 * (server/routes/integrations.ts callback page → client/src/hooks/use-integration-catalog.ts
 * connectNative). Under `same-origin`, the cross-origin round-trip triggers a
 * browsing-context-group switch that severs `window.opener` (it becomes null),
 * so the message is never sent and the connect UI never refreshes — even though
 * the connection persisted. `same-origin-allow-popups` keeps the opener link for
 * popups WE open while still isolating this document from cross-origin openers.
 * (COEP is already off, so the app is not crossOriginIsolated regardless — this
 * downgrade costs nothing in the current posture.)
 *
 * The Composio connect path polls a status endpoint instead of postMessage, so
 * it is unaffected by COOP; this header only matters for the native popup flow.
 */
export const securityHeaders = helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
});
