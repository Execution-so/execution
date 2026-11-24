/**
 * Route-level tests for /api/users/me/preferences (PATCH).
 *
 * Uses the same direct-handler-dispatch pattern as onboarding.test.ts and
 * pulse.authz.test.ts: no supertest, mocks middleware + db/storage.
 *
 * The goal of these tests is to lock the contract that PATCH /me/preferences:
 *  1. Uses the `||` jsonb shallow-merge for coachmarksSeen (not a full overwrite)
 *  2. Uses `'{}'::jsonb` for the reset path (empty patch)
 *  3. Returns { user: sanitizedUser } on success
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1", email: "u@test.com", fullName: "U", isSystemAdmin: false };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = (req.headers["x-workspace-id"] as string) ?? "ws-1";
    req.workspaceRole = "owner";
    next();
  },
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

// Capture what db.update().set() was called with so we can assert the
// coachmarksSeen SQL fragment shape.
const dbMocks = vi.hoisted(() => {
  const setMock = vi.fn().mockReturnThis();
  const whereMock = vi.fn().mockResolvedValue([]);
  const updateMock = vi.fn().mockReturnValue({ set: setMock });
  // Attach set + where to setMock for chaining
  setMock.mockReturnValue({ where: whereMock });
  return { db: { update: updateMock }, _set: setMock, _where: whereMock };
});

vi.mock("../db", () => ({
  db: dbMocks.db,
  pool: {} as any,
}));

const storageMocks = vi.hoisted(() => ({
  getUser: vi.fn(),
}));

vi.mock("../storage", () => storageMocks);

vi.mock("../lib/auth", () => ({
  sanitizeUser: (u: any) => u,
}));

// Import AFTER the mocks are wired
import usersRouter from "./users";

// ---------------------------------------------------------------------------
// Dispatch helpers (canonical pattern from onboarding.test.ts)
// ---------------------------------------------------------------------------

function findHandlers(
  method: "get" | "patch",
  path: string,
): Array<(req: any, res: any, next: any) => any> {
  const stack = (usersRouter as any).stack as any[];
  for (const layer of stack) {
    if (layer.route?.path === path && layer.route.methods?.[method]) {
      return layer.route.stack.map((s: any) => s.handle);
    }
  }
  throw new Error(`${method.toUpperCase()} ${path} handler not found in router stack`);
}

async function runHandlerStack(
  handlers: Array<(req: any, res: any, next: any) => any>,
  req: any,
  res: any,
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
      if (result && typeof (result as any).then === "function") {
        (result as Promise<unknown>).then(
          () => {
            if (!nextCalled) resolve();
          },
          (e: any) => {
            nextErr = e;
            resolve();
          },
        );
      } else if (!nextCalled) {
        resolve();
      }
    });
    if (nextErr) throw nextErr;
    if (!nextCalled) return;
  }
}

function makeRes() {
  const json = vi.fn();
  const status = vi.fn().mockReturnThis();
  return { json, status } as any;
}

function snapshotRes(res: any): { status: number; json: any } {
  const lastStatusCall = res.status.mock.calls[res.status.mock.calls.length - 1];
  const status = lastStatusCall ? lastStatusCall[0] : 200;
  const lastJsonCall = res.json.mock.calls[res.json.mock.calls.length - 1];
  const json = lastJsonCall ? lastJsonCall[0] : undefined;
  return { status, json };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("PATCH /api/users/me/preferences — coachmarksSeen shallow-merge", () => {
  beforeEach(() => {
    dbMocks._set.mockClear();
    dbMocks._where.mockClear();
    dbMocks.db.update.mockClear();
    storageMocks.getUser.mockReset();
  });

  it("uses || jsonb merge for a non-empty coachmarksSeen patch", async () => {
    // Arrange: db.update chain resolves; getUser returns a user with merged data
    storageMocks.getUser.mockResolvedValueOnce({
      id: "user-1",
      email: "u@test.com",
      fullName: "U",
      coachmarksSeen: {
        plans: "2026-05-10T12:00:00Z",
        initiatives: "2026-05-10T12:00:00Z",
        roadmap: "2026-05-10T12:00:00Z",
      },
    });

    const handlers = findHandlers("patch", "/me/preferences");
    const req: any = {
      body: { coachmarksSeen: { roadmap: "2026-05-10T12:00:00Z" } },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);

    const out = snapshotRes(res);
    // Response should be 200 (no status call = default 200)
    expect(out.status).toBe(200);
    expect(out.json?.success).toBe(true);
    expect(out.json?.data?.user).toBeDefined();

    // Assert the set call included a coachmarksSeen key whose value is a Drizzle
    // SQL fragment containing the `||` merge operator — not a plain overwrite.
    expect(dbMocks._set).toHaveBeenCalledTimes(1);
    const setArg = dbMocks._set.mock.calls[0][0];
    expect(setArg).toHaveProperty("coachmarksSeen");

    // Drizzle SQL objects have a `queryChunks` array of {sql, params} pieces.
    // We look for the `||` string literal in one of those chunks.
    const coachmarksSqlFragment = setArg.coachmarksSeen;
    expect(coachmarksSqlFragment).not.toBeNull();
    expect(typeof coachmarksSqlFragment).not.toBe("string");

    // Walk the queryChunks to find the `||` operator chunk.
    // Drizzle SQL queryChunks are either: { value: string[] } for raw SQL
    // strings, or plain strings for interpolated parameters.
    const queryChunks: any[] = coachmarksSqlFragment?.queryChunks ?? [];
    const hasMergeOperator = queryChunks.some(
      (chunk: any) =>
        Array.isArray(chunk?.value) &&
        chunk.value.some((v: any) => typeof v === "string" && v.includes("||")),
    );
    expect(hasMergeOperator).toBe(true);
  });

  it("uses '{}'::jsonb for the reset path (empty coachmarksSeen patch)", async () => {
    storageMocks.getUser.mockResolvedValueOnce({
      id: "user-1",
      email: "u@test.com",
      fullName: "U",
      coachmarksSeen: {},
    });

    const handlers = findHandlers("patch", "/me/preferences");
    const req: any = {
      body: { coachmarksSeen: {} },
    };
    const res = makeRes();
    await runHandlerStack(handlers, req, res);

    const out = snapshotRes(res);
    expect(out.status).toBe(200);

    expect(dbMocks._set).toHaveBeenCalledTimes(1);
    const setArg = dbMocks._set.mock.calls[0][0];
    expect(setArg).toHaveProperty("coachmarksSeen");

    // For the reset path the fragment is sql`'{}'::jsonb` — a SQL object
    // with a single chunk containing `'{}'::jsonb`, no `||` operator.
    const coachmarksSqlFragment = setArg.coachmarksSeen;
    expect(coachmarksSqlFragment).not.toBeNull();
    expect(typeof coachmarksSqlFragment).not.toBe("string");

    const queryChunks: any[] = coachmarksSqlFragment?.queryChunks ?? [];
    // Drizzle queryChunks: { value: string[] } for raw SQL, plain string for params.
    // Should contain the empty-object jsonb literal in a raw SQL chunk
    const hasEmptyJsonb = queryChunks.some(
      (chunk: any) =>
        Array.isArray(chunk?.value) &&
        chunk.value.some((v: any) => typeof v === "string" && v.includes("'{}'::jsonb")),
    );
    expect(hasEmptyJsonb).toBe(true);
    // Should NOT contain `||` (that's the merge path)
    const hasMergeOperator = queryChunks.some(
      (chunk: any) =>
        Array.isArray(chunk?.value) &&
        chunk.value.some((v: any) => typeof v === "string" && v.includes("||")),
    );
    expect(hasMergeOperator).toBe(false);
  });
});
