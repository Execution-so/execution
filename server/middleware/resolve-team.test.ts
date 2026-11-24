import { describe, it, expect, vi } from "vitest";

vi.mock("../storage", () => ({
  getUser: vi.fn(),
  getWorkspaceMember: vi.fn(),
  getTeam: vi.fn(async (id: string) => (id === "t-mine" ? { id, workspaceId: "ws-1" } : id === "t-theirs" ? { id, workspaceId: "ws-2" } : undefined)),
  getUserTeamRole: vi.fn(async () => ({ role: "editor" })),
}));

import { resolveTeam } from "./auth";

async function call(teamId: string) {
  const req: any = { params: { teamId }, headers: {}, workspaceId: "ws-1", workspaceRole: "editor", user: { id: "u1" } };
  const res: any = { status: vi.fn(() => res), json: vi.fn() };
  const next = vi.fn();
  await resolveTeam(req, res, next);
  return { req, res, next };
}

describe("resolveTeam", () => {
  // fails_when=another workspace's team answers differently from a missing one
  it("answers another workspace's team as it answers a missing one: 404", async () => {
    const theirs = await call("t-theirs");
    const missing = await call("t-missing");
    expect(theirs.res.status).toHaveBeenCalledWith(404);
    expect(theirs.res.json.mock.calls).toEqual(missing.res.json.mock.calls);
    expect(theirs.next).not.toHaveBeenCalled();
  });

  it("passes this workspace's team on with the caller's team role", async () => {
    const { req, next } = await call("t-mine");
    expect(next).toHaveBeenCalled();
    expect(req).toMatchObject({ teamId: "t-mine", teamRole: "editor" });
  });
});
