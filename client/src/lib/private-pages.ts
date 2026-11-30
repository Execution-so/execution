import { SHARED_REPORT_PATH } from "@shared/shared-report";
import { SHARED_ROADMAP_PATH } from "@shared/shared-roadmap";

/**
 * Pages where analytics and error reporting must not start. Both record the
 * page's address and can record its content.
 *
 * A shared report is read by people outside the workspace, and its address
 * carries the link's secret after "#": a recorded address would be a working
 * link in someone else's tool. An invitation, a password reset and an email
 * confirmation carry a live token in theirs for the same reason, and the
 * Google and GitHub sign in return pages (/auth/...) carry the session's
 * access and refresh tokens. Their sign in events go unsent, a trade made
 * on 2026-11-13.
 */
const PRIVATE_PATHS = [SHARED_REPORT_PATH, SHARED_ROADMAP_PATH, "/invitations", "/reset-password", "/verify-email", "/auth"];

export function isPrivatePage(pathname: string): boolean {
  return PRIVATE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
