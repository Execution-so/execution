// Wire contract for the joiner's welcome card on Momentum. One file for the
// route (GET /api/workspaces/:workspaceId/me/welcome, server/lib/onboarding/
// joiner-welcome.ts) and the client hook (client/src/hooks/use-joiner-welcome.ts).

export interface JoinerWelcomeKeyResult {
  id: string;
  title: string;
  planId: string;
  planName: string;
  status: string;
}

export type JoinerWelcome =
  | { show: false }
  | {
      show: true;
      role: "admin" | "editor" | "viewer";
      workspaceName: string;
      /** Full name of whoever sent the invitation, when the member row names one. */
      invitedBy: string | null;
      /** The caller's teams in this workspace. */
      teams: string[];
      /** Every Key Result the caller owns here; `keyResults` holds the first three. */
      keyResultCount: number;
      keyResults: JoinerWelcomeKeyResult[];
    };

/** A joiner sees the card for this long after joining. */
export const JOINER_WELCOME_DAYS = 14;
