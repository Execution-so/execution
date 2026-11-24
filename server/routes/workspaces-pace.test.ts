/**
 * Handler-level test for PATCH /api/workspaces/:workspaceId/pace-enabled.
 *
 * The repo doesn't currently use supertest for any other tests (route handlers
 * are mostly thin), so we exercise the registered Express handler stack
 * directly via mock req/res. The middleware layer is mocked to focus on the
 * route's input validation + DB write contract.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.mock("../db", () => {
  const updateSet = vi.fn().mockReturnValue({
    where: vi.fn().mockResolvedValue(undefined),
  });
  const update = vi.fn().mockReturnValue({ set: updateSet });
  return {
    db: { update },
    __mocks__: { update, updateSet },
  };
});

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "u1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = req.params?.workspaceId ?? "ws1";
    req.workspaceRole = "owner";
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

import workspacesPaceRouter from "./workspaces-pace";
import * as dbModule from "../db";
const { update, updateSet } = (dbModule as any).__mocks__ as {
  update: ReturnType<typeof vi.fn>;
  updateSet: ReturnType<typeof vi.fn>;
};

function findHandler() {
  // Express Router stores layers; pull the PATCH route's full middleware stack.
  const stack = (workspacesPaceRouter as any).stack as any[];
  for (const layer of stack) {
    if (layer.route?.path === "/:workspaceId/pace-enabled") {
      const methods = layer.route.methods;
      if (methods.patch) {
        return layer.route.stack.map((s: any) => s.handle);
      }
    }
  }
  throw new Error("PATCH /:workspaceId/pace-enabled handler not found");
}

async function runHandlerStack(
  handlers: Array<(req: any, res: any, next: any) => any>,
  req: Partial<Request>,
  res: Partial<Response>,
) {
  for (const handler of handlers) {
    let nextCalled = false;
    let nextErr: any = null;
    await new Promise<void>((resolve) => {
      const next = (err?: any) => {
        nextCalled = true;
        nextErr = err;
        resolve();
      };
      const result = handler(req, res, next);
      if (result && typeof result.then === "function") {
        result.then(() => {
          if (!nextCalled) resolve();
        }, (e: any) => {
          nextErr = e;
          resolve();
        });
      } else if (!nextCalled) {
        // Sync handler that didn't call next — assume terminal.
        resolve();
      }
    });
    if (nextErr) throw nextErr;
    if (!nextCalled) return; // handler ended the response
  }
}

describe("PATCH /api/workspaces/:workspaceId/pace-enabled", () => {
  beforeEach(() => {
    update.mockClear();
    updateSet.mockClear();
  });

  it("accepts a boolean and returns 200", async () => {
    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      body: { paceEnabled: false },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);
    expect(json).toHaveBeenCalledWith({ success: true });
    expect(update).toHaveBeenCalledTimes(1);
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ paceEnabled: false }),
    );
  });

  it("rejects non-boolean", async () => {
    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      body: { paceEnabled: "yes" },
      headers: {},
    };
    await runHandlerStack(handlers, req, res);
    expect(status).toHaveBeenCalledWith(400);
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects missing paceEnabled field", async () => {
    const handlers = findHandler();
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const res: any = { status, json };
    const req: any = {
      params: { workspaceId: "ws1" },
      body: {},
      headers: {},
    };
    await runHandlerStack(handlers, req, res);
    expect(status).toHaveBeenCalledWith(400);
    expect(update).not.toHaveBeenCalled();
  });
});
