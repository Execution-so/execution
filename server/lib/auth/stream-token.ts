/**
 * Single-use stream-token mint + verify.
 *
 * Single-use is enforced in Postgres (`consumed_stream_jtis`, F4 E13): the
 * first verify records the jti, so a token spent on one replica is refused
 * on every other one. Before 2026-09-22 this was a process-local Map, which
 * only held on a single-replica deploy.
 */
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import { consumeJtiOnce } from "./consumed-jti-store";

/**
 * Stream-token claims.
 *
 * Originally minted for Phase 3 onboarding SSE (`conversationId` required).
 * Task 12 (Dashboard v3 pace-narrative SSE) reuses this same mint/verify
 * primitive but binds the token to a `surface` + optional `teamId` instead
 * of a conversation. To keep the cross-cutting JWT helper generic without
 * forking it, both axes are optional on the claims; callers enforce their
 * own contract (pulse requires `conversationId`; dashboard requires
 * `surface` and reads `teamId`/`purpose`).
 *
 * `purpose` is a free-form discriminator so a token minted for one feature
 * cannot be replayed against another's SSE endpoint. NOT defaulted at mint:
 * Phase 3 (pulse) callers don't pass `purpose`, so their tokens have
 * `purpose: undefined`. Endpoint handlers must enforce the contract at the
 * boundary — dashboard rejects any token whose `purpose !== "dashboard-narrative-stream"`
 * (including undefined), and pulse rejects any token missing `conversationId`.
 * Together this blocks cross-endpoint replay in both directions without
 * forcing pulse's existing minted tokens to be re-issued with a new field.
 */
export interface StreamTokenClaims {
  userId: string;
  workspaceId: string;
  conversationId?: string;
  surface?: string;
  teamId?: string;
  purpose?: string;
  /**
   * Task 9 (Pace Bucket 2 v1, codex X10): binds a chat stream token to the
   * specific user-message id that triggered the request. The SSE endpoint
   * cross-checks this against the latest message in the conversation to
   * detect divergence (e.g. user sent another message after token mint).
   * Optional so onboarding/dashboard callers don't need to set it.
   */
  lastMessageId?: string;
  /**
   * Pace Bucket 2 v1.1: the user's current page context at submit time.
   * Carried in claims so the SSE handler can populate the NAVIGATION line
   * in the system prompt — without it, Haiku skips plan_workflow because it
   * can't anchor "this plan/KR" to a specific entity. Optional so
   * onboarding/dashboard SSE flows that don't have a page context can omit it.
   */
  pageContext?: { page: string; section: string; pathname: string };
  jti: string;
}

export interface MintArgs {
  userId: string;
  workspaceId: string;
  conversationId?: string;
  surface?: string;
  teamId?: string;
  purpose?: string;
  lastMessageId?: string;
  pageContext?: { page: string; section: string; pathname: string };
}

const TOKEN_TTL_SECONDS = 60;
// The row outlives the token by this much, so a replica whose clock runs
// behind still finds the jti while jwt.verify there accepts the token.
const JTI_ROW_SLACK_MS = 60_000;

const usable = (s: string | undefined): s is string => !!s && s.length >= 32;

function getSecret(): string {
  const s = process.env.STREAM_TOKEN_SECRET;
  if (!usable(s)) {
    throw new Error(
      "STREAM_TOKEN_SECRET environment variable is required (32+ chars). Generate via: openssl rand -base64 32",
    );
  }
  return s;
}

/**
 * What boot says about the secret. Pace chat and the first plan draft both
 * stream, and every stream opens with a token signed by it, so production
 * refuses to start without one. Development carries on with a warning: much
 * of the app works with no Pace.
 */
export function streamSecretBootProblem(
  secret: string | undefined,
  nodeEnv: string | undefined,
): { fatal: boolean; message: string } | null {
  if (usable(secret)) return null;
  return {
    fatal: nodeEnv === "production",
    message:
      "STREAM_TOKEN_SECRET (32+ chars) is not set, so Pace cannot answer. " +
      "Generate one via: openssl rand -base64 32",
  };
}

export function mintStreamToken(args: MintArgs): { token: string; expiresIn: number } {
  const secret = getSecret();
  const jti = randomUUID();
  const claims: StreamTokenClaims = {
    userId: args.userId,
    workspaceId: args.workspaceId,
    jti,
  };
  if (args.conversationId !== undefined) claims.conversationId = args.conversationId;
  if (args.surface !== undefined) claims.surface = args.surface;
  if (args.teamId !== undefined) claims.teamId = args.teamId;
  if (args.purpose !== undefined) claims.purpose = args.purpose;
  if (args.lastMessageId !== undefined) claims.lastMessageId = args.lastMessageId;
  if (args.pageContext !== undefined) claims.pageContext = args.pageContext;
  const token = jwt.sign(claims, secret, { expiresIn: TOKEN_TTL_SECONDS });
  return { token, expiresIn: TOKEN_TTL_SECONDS };
}

export type VerifyResult =
  | { ok: true; claims: StreamTokenClaims }
  | { ok: false; code: "expired" | "invalid_signature" | "already_consumed" | "malformed" };

export async function verifyStreamToken(token: string): Promise<VerifyResult> {
  const secret = getSecret();

  let claims: StreamTokenClaims;
  let expSeconds: number;
  try {
    const payload = jwt.verify(token, secret) as any;
    if (
      typeof payload.userId !== "string" ||
      typeof payload.workspaceId !== "string" ||
      typeof payload.jti !== "string"
    ) {
      return { ok: false, code: "malformed" };
    }
    claims = {
      userId: payload.userId,
      workspaceId: payload.workspaceId,
      jti: payload.jti,
    };
    expSeconds = typeof payload.exp === "number" ? payload.exp : Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
    if (typeof payload.conversationId === "string") claims.conversationId = payload.conversationId;
    if (typeof payload.surface === "string") claims.surface = payload.surface;
    if (typeof payload.teamId === "string") claims.teamId = payload.teamId;
    if (typeof payload.purpose === "string") claims.purpose = payload.purpose;
    if (typeof payload.lastMessageId === "string") claims.lastMessageId = payload.lastMessageId;
    if (
      payload.pageContext &&
      typeof payload.pageContext === "object" &&
      typeof payload.pageContext.page === "string" &&
      typeof payload.pageContext.section === "string" &&
      typeof payload.pageContext.pathname === "string"
    ) {
      claims.pageContext = {
        page: payload.pageContext.page,
        section: payload.pageContext.section,
        pathname: payload.pageContext.pathname,
      };
    }
  } catch (err: any) {
    if (err.name === "TokenExpiredError") return { ok: false, code: "expired" };
    if (err.name === "JsonWebTokenError") return { ok: false, code: "invalid_signature" };
    return { ok: false, code: "malformed" };
  }

  if (!(await consumeJtiOnce(claims.jti, new Date(expSeconds * 1000 + JTI_ROW_SLACK_MS)))) {
    return { ok: false, code: "already_consumed" };
  }

  return { ok: true, claims };
}
