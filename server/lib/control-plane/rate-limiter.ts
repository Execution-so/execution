import { Request, Response, NextFunction } from "express";

interface WindowEntry {
  timestamps: number[];
}

const windows = new Map<string, WindowEntry>();

const WINDOW_MS = 60 * 1000; // 1 minute
const MAX_REQUESTS = 60;

// Cleanup stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  const keys = Array.from(windows.keys());
  for (const key of keys) {
    const entry = windows.get(key)!;
    entry.timestamps = entry.timestamps.filter((t: number) => now - t < WINDOW_MS);
    if (entry.timestamps.length === 0) {
      windows.delete(key);
    }
  }
}, 5 * 60 * 1000);

/**
 * In-memory sliding window rate limiter for the Control Plane API.
 * 60 requests per minute per workspace.
 */
export function controlPlaneRateLimiter(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const workspaceId = req.workspaceId;
  if (!workspaceId) {
    return next();
  }

  const now = Date.now();
  const key = `cp:${workspaceId}`;
  let entry = windows.get(key);

  if (!entry) {
    entry = { timestamps: [] };
    windows.set(key, entry);
  }

  // Remove timestamps outside the window
  entry.timestamps = entry.timestamps.filter((t) => now - t < WINDOW_MS);

  if (entry.timestamps.length >= MAX_REQUESTS) {
    const oldestInWindow = entry.timestamps[0];
    const retryAfter = Math.ceil((oldestInWindow + WINDOW_MS - now) / 1000);
    res.set("Retry-After", String(retryAfter));
    return res.status(429).json({
      error: "Too many requests",
      retryAfter,
    });
  }

  entry.timestamps.push(now);
  next();
}
