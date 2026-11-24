/**
 * The Pace-side twin of requireEditor and requireAdmin (server/middleware/auth.ts).
 * Pace's chat routes take any workspace member, a viewer included, so each tool
 * that writes asks here for the role its REST route asks for.
 *
 * An allow-list: a role this does not know is refused. No imports on purpose,
 * so a handler test that mocks the database still runs the real check.
 */
export function hasWorkspaceRole(role: string, min: "editor" | "admin"): boolean {
  if (role === "owner" || role === "admin") return true;
  return min === "editor" && role === "editor";
}

/** What a view-only member's Pace is told when a tool that writes refuses. */
export const VIEW_ONLY_REFUSAL =
  "This member is view only in this workspace, so Pace cannot make this change for them. " +
  "A workspace owner or admin can change the role.";
