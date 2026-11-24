import rateLimit, { ipKeyGenerator } from "express-rate-limit";

// The envelope, with the specific line as the error the client shows.
const json429 = (message: string) => ({ success: false, error: message });

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many login attempts. Try again in 15 minutes."),
});

export const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many signups from this address. Try again in an hour."),
});

export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many password reset requests. Try again in an hour."),
});

export const tokenSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many attempts. Try again later."),
});

export const streamTokenLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 10,           // 10 tokens minted per IP/user per minute
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many stream-token requests. Try again in a minute."),
  // Always keys by IP because this limiter runs BEFORE requireAuth in the
  // chain, so req.user is undefined here. ipKeyGenerator is the express-rate-
  // limit helper that handles IPv6 safely (raw req.ip would let IPv6 users
  // bypass limits). Acceptable for closed-beta scope; revisit when scaling
  // (could move limiter after requireAuth, but then unauth probes wouldn't
  // be rate-limited at all).
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req.ip),
});

// Per-workspace cap for AI narrative compute endpoints (Pace Ch.5 plan-detail
// callout and future single-shot narrative endpoints). The budget is already
// enforced per-workspace by `checkTokenBudget`; this limiter prevents a
// single workspace from spamming the route in a tight loop and flooding
// Anthropic. Mounted AFTER `requireAuth`+`requireWorkspace` so `req.user`
// and the URL param are both populated.
export const aiNarrativeLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 30,           // 30 requests per workspace per minute
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many AI narrative requests. Try again in a minute."),
  // Key primarily by workspace (URL param, same shape requireWorkspace asserts)
  // since the budget is per-workspace. Fall back to user id, then ipKeyGenerator
  // for IPv6-safe defaulting if the chain runs in an unexpected order.
  keyGenerator: (req: any) => {
    const wsId = req.params?.workspaceId;
    if (wsId) return `ws:${wsId}`;
    if (req.user?.id) return `u:${req.user.id}`;
    return ipKeyGenerator(req.ip);
  },
});

// The one read that takes no sign in: a shared report, opened by its link.
// The token is 256 random bits, so this is not what stops guessing. It keeps
// one address from holding the database busy.
export const sharedReportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many requests. Try again in a few minutes."),
});
