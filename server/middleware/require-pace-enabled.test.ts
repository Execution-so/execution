import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../storage", () => ({
  getWorkspace: vi.fn(),
}));

import { requireWorkspacePaceEnabled } from "./require-pace-enabled";
import { getWorkspace } from "../storage";

describe("requireWorkspacePaceEnabled", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: NextFunction;

  beforeEach(() => {
    vi.mocked(getWorkspace).mockReset();
    req = { headers: { "x-workspace-id": "ws1" } };
    res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    next = vi.fn();
  });

  it("calls next when paceEnabled is true", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: true,
    } as any);
    await requireWorkspacePaceEnabled(req as Request, res as Response, next);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("returns 403 with code PACE_DISABLED when paceEnabled is false", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce({
      id: "ws1",
      paceEnabled: false,
    } as any);
    await requireWorkspacePaceEnabled(req as Request, res as Response, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: "Pace is disabled for this workspace",
      code: "PACE_DISABLED",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 400 if no workspace header", async () => {
    req.headers = {};
    await requireWorkspacePaceEnabled(req as Request, res as Response, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 404 when workspace does not exist", async () => {
    vi.mocked(getWorkspace).mockResolvedValueOnce(undefined as any);
    await requireWorkspacePaceEnabled(req as Request, res as Response, next);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "Workspace not found" });
    expect(next).not.toHaveBeenCalled();
  });

  it("reuses req.workspace if already populated by prior middleware (no extra DB call)", async () => {
    (req as any).workspace = { id: "ws1", paceEnabled: true };
    await requireWorkspacePaceEnabled(req as Request, res as Response, next);
    expect(next).toHaveBeenCalledWith();
    expect(getWorkspace).not.toHaveBeenCalled();
  });

  it("blocks via cached req.workspace when paceEnabled is false", async () => {
    (req as any).workspace = { id: "ws1", paceEnabled: false };
    await requireWorkspacePaceEnabled(req as Request, res as Response, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(getWorkspace).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});
