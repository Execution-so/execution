import type { RequestHandler } from "express";

/**
 * 301 page GET/HEAD requests on a legacy host to the canonical origin (spec E2).
 * /api/* is exempt so an OAuth callback started on the old host completes there,
 * and /api/health keeps answering 200 on every attached domain.
 */
export function hostRedirect(opts: { canonical: string; legacyHosts: readonly string[] }): RequestHandler {
  const legacy = new Set(opts.legacyHosts.map((h) => h.toLowerCase()));
  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (req.path.startsWith("/api/")) return next();
    const host = (req.hostname || "").toLowerCase();
    if (!legacy.has(host)) return next();
    res.redirect(301, `${opts.canonical}${req.originalUrl}`);
  };
}
