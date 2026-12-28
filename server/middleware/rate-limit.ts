import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

// Behind Railway's edge, req.ip is one of several rotating proxy addresses, so
// it splits one client across buckets and puts strangers in the same bucket
// (found on the 2026-11-28 prod retest). The edge sets X-Real-IP to the client
// address. Off Railway a client could send that header itself, so it is read
// only on Railway. Audit rows and the contact form record this address.
export function clientIp(req: Request): string | undefined {
  const real = process.env.RAILWAY_DEPLOYMENT_ID ? req.get("x-real-ip")?.trim() : undefined;
  return real || req.ip;
}

// The limiters' key: ipKeyGenerator groups IPv6 by subnet so a user cannot rotate.
export function clientKey(req: Request): string {
  return ipKeyGenerator(clientIp(req) || "");
}

// The envelope, with the specific line as the error the client shows.
const json429 = (message: string) => ({ success: false, error: message });

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: json429("Too many login attempts. Try again in 15 minutes."),
});

// A second layer behind the per-address limits: one account guessed from many
// addresses (#538 security review). Keyed by the typed email, lowercased; a
// request with no email falls back to the address. The cost, accepted by
// Sohaib on 2026-11-28: a stranger can block one email's password sign in for
// 15 minutes; magic link and GitHub still work, and the message says so.
const emailKey = (req: Request): string => {
  const email = typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : "";
  return email ? `email:${email}` : clientKey(req);
};

export const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: emailKey,
  message: json429("Too many failed sign in attempts for this email. Try again in 15 minutes, or sign in with a magic link."),
});

export const passwordResetEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: emailKey,
  message: json429("Too many password reset requests. Try again in an hour."),
});

export const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: json429("Too many signups from this address. Try again in an hour."),
});

export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: json429("Too many password reset requests. Try again in an hour."),
});

export const tokenSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: clientKey,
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
  keyGenerator: (req: any) => req.user?.id || clientKey(req),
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
    return clientKey(req);
  },
});

// Billing routes that call Stripe (subscribe, portal, the return page's sync).
// Every workspace shares one Stripe account and its API rate limit, so one
// member looping the sync must not slow checkout and webhooks for the rest.
// The return page polls every 10 s, far under this. Keyed per member and
// workspace, so one member (a viewer looping the sync) cannot use up an owner's
// subscribe or portal. Mounted after requireWorkspace.
export const stripeCallLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json429("Too many billing requests. Try again in a minute."),
  keyGenerator: (req: any) => `ws:${req.params?.workspaceId ?? ""}:u:${req.user?.id ?? clientKey(req)}`,
});

// The one read that takes no sign in: a shared report, opened by its link.
// The token is 256 random bits, so this is not what stops guessing. It keeps
// one address from holding the database busy.
export const sharedReportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: json429("Too many requests. Try again in a few minutes."),
});

// The public read of a shared roadmap: the same rule as a shared report.
export const sharedRoadmapLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: json429("Too many requests. Try again in a few minutes."),
});

// Per-user cap on POST /api/pulse/onboarding. A full interview is at most 11
// user turns (FORCE_COMPLETE_AT), so 20 per 15 minutes leaves room for retries
// without allowing unbounded engine-model loops. Mounted after requireAuth.
export const onboardingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req: any) => (req.user?.id ? `u:${req.user.id}` : clientKey(req)),
  message: json429("Too many onboarding requests. Try again in a few minutes."),
});

// Tighter cap for pre-workspace onboarding turns (neither workspaceId nor
// conversationId in the body), which run the engine model on the platform key
// before a workspace token budget exists. Mounted after requireAuth.
export const preWorkspaceOnboardingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: (req: any) => {
    const ws = req.body?.workspaceId;
    const conv = req.body?.conversationId;
    return Boolean(
      (typeof ws === "string" && ws.trim().length > 0) ||
      (typeof conv === "string" && conv.trim().length > 0),
    );
  },
  keyGenerator: (req: any) => (req.user?.id ? `u:${req.user.id}` : clientKey(req)),
  message: json429("Too many pre-workspace onboarding requests. Create a workspace or try again later."),
});
