/**
 * Tests for POST /mappings write-side repo validation in github-app.ts.
 *
 * Security crux (backlog.md §17.1): the read tools defend against a poisoned
 * initiative_github_mappings row by intersecting with listInstallationRepos at
 * read time. This suite hardens the write path itself: a repoFullName that
 * isn't in the installation's accessible repo list must be rejected on insert,
 * not merely filtered out later.
 *
 * Strategy: mirror github-app.returnto.test.ts — mock auth/tier middleware,
 * the GitHub App client, storage, and a chainable db.select mock, then invoke
 * the POST /mappings handler directly (no supertest, no real DB).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "test-jwt-secret";
  process.env.SESSION_SECRET ||= "test-secret-for-mappings";
});

// ---- Mock auth middleware -------------------------------------------------
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1" };
    next();
  },
  requireWorkspace: (req: any, _res: any, next: any) => {
    req.workspaceId = "ws-1";
    next();
  },
  // The pull request routes mounted under this router name it at import.
  requireEditor: (_req: any, _res: any, next: any) => next(),
}));

// ---- Mock tier guard (feature gate always passes) --------------------------
vi.mock("../lib/billing/tier-guard", () => ({
  requireFeature: () => (_req: any, _res: any, next: any) => next(),
}));

// ---- Mock GitHub App client -------------------------------------------------
vi.mock("../lib/integrations/github-app/client", () => ({
  isGithubAppConfigured: vi.fn(() => true),
  buildInstallUrl: vi.fn(() => "https://github.com/apps/test/installations/new"),
  listInstallationRepos: vi.fn(),
  listRepoBranches: vi.fn(),
}));

// ---- Mock storage ------------------------------------------------------------
vi.mock("../storage", () => ({
  upsertGithubInstallation: vi.fn(),
  getGithubInstallationByWorkspace: vi.fn(),
  getActiveMappingsForInitiative: vi.fn(),
  listActiveMappingsForWorkspace: vi.fn().mockResolvedValue([]),
  listProposedMappingsForWorkspace: vi.fn(),
  createMapping: vi.fn(),
  setMappingStatus: vi.fn(),
  deleteMapping: vi.fn(),
}));

// ---- Mock db: select(...).from(...).where(...).limit(...) -> Promise<rows[]> ----
vi.mock("../db", () => {
  const selectLimit = vi.fn().mockResolvedValue([]);
  const selectWhere = vi.fn().mockReturnValue({ limit: selectLimit });
  const selectFrom = vi.fn().mockReturnValue({ where: selectWhere });
  const select = vi.fn().mockReturnValue({ from: selectFrom });
  return {
    db: { select },
    __mocks__: { select, selectFrom, selectWhere, selectLimit },
  };
});

import githubRouter from "./github-app";
import * as dbModule from "../db";
import { listInstallationRepos } from "../lib/integrations/github-app/client";
import {
  getGithubInstallationByWorkspace,
  createMapping,
  listActiveMappingsForWorkspace,
} from "../storage";

const { selectLimit } = (dbModule as any).__mocks__ as {
  selectLimit: ReturnType<typeof vi.fn>;
};

function getPostMappingsHandler() {
  const layer = (githubRouter as any).stack.find(
    (l: any) => l.route?.path === "/mappings" && l.route?.methods?.post
  );
  if (!layer) throw new Error("POST /mappings route not found");
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle as (req: Request, res: Response) => Promise<void>;
}

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    query: {},
    params: {},
    body: {},
    headers: {},
    user: { id: "user-1" } as any,
    workspaceId: "ws-1",
    ...overrides,
  } as unknown as Request;
}

function makeRes() {
  const res: Partial<Response> & { _status?: number; _json?: any } = {};
  res.status = vi.fn((code: number) => {
    res._status = code;
    return res as Response;
  });
  res.json = vi.fn((body: any) => {
    res._json = body;
    return res as Response;
  });
  return res;
}

const INSTALLATION_ROW = { id: "gi-1", workspaceId: "ws-1", installationId: "42" };
const INIT_ROW = [{ id: "init-1" }];

describe("POST /mappings — write-side repo validation (backlog §17.1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectLimit.mockResolvedValue([]);
    vi.mocked(getGithubInstallationByWorkspace).mockResolvedValue(INSTALLATION_ROW as any);
    vi.mocked(listActiveMappingsForWorkspace).mockResolvedValue([]);
    vi.mocked(createMapping).mockResolvedValue({ id: "map-1", repoFullName: "org/repo" } as any);
  });

  it("rejects a repoFullName outside the installation's accessible repos (400, envelope, no write)", async () => {
    selectLimit.mockResolvedValueOnce(INIT_ROW); // initiative lookup succeeds
    vi.mocked(listInstallationRepos).mockResolvedValue([
      { id: 1, full_name: "org/allowed-repo", private: false, default_branch: "main" },
    ] as any);

    const handler = getPostMappingsHandler();
    const req = makeReq({ body: { initiativeId: "init-1", repoFullName: "attacker/repo" } });
    const res = makeRes();

    await handler(req, res as Response);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res._json).toEqual({
      success: false,
      error: expect.stringContaining("attacker/repo"),
    });
    expect(createMapping).not.toHaveBeenCalled();
  });

  it("writes the mapping when repoFullName is in the installation's accessible repos", async () => {
    selectLimit.mockResolvedValueOnce(INIT_ROW); // initiative lookup
    vi.mocked(listInstallationRepos).mockResolvedValue([
      { id: 1, full_name: "org/allowed-repo", private: false, default_branch: "main" },
    ] as any);

    const handler = getPostMappingsHandler();
    const req = makeReq({ body: { initiativeId: "init-1", repoFullName: "org/allowed-repo" } });
    const res = makeRes();

    await handler(req, res as Response);

    expect(createMapping).toHaveBeenCalledOnce();
    expect(createMapping).toHaveBeenCalledWith(
      expect.objectContaining({ repoFullName: "org/allowed-repo" })
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true })
    );
  });

  it("accepts a case-insensitive owner/repo match", async () => {
    selectLimit.mockResolvedValueOnce(INIT_ROW); // initiative lookup
    vi.mocked(listInstallationRepos).mockResolvedValue([
      { id: 1, full_name: "Org/AllowedRepo", private: false, default_branch: "main" },
    ] as any);

    const handler = getPostMappingsHandler();
    const req = makeReq({ body: { initiativeId: "init-1", repoFullName: "org/allowedrepo" } });
    const res = makeRes();

    await handler(req, res as Response);

    expect(createMapping).toHaveBeenCalledOnce();
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true })
    );
  });

  // protects=the pricing table, which limits teams and Pace and never repositories;
  // fails_when=the old cap of three mapped repositories below Enterprise comes back.
  it("maps a fourth repository, on any tier", async () => {
    selectLimit.mockResolvedValueOnce(INIT_ROW); // initiative lookup
    vi.mocked(listActiveMappingsForWorkspace).mockResolvedValue([{}, {}, {}] as any);
    vi.mocked(listInstallationRepos).mockResolvedValue([
      { id: 1, full_name: "org/fourth", private: false, default_branch: "main" },
    ] as any);

    const res = makeRes();
    await getPostMappingsHandler()(
      makeReq({ body: { initiativeId: "init-1", repoFullName: "org/fourth" } }),
      res as Response,
    );

    expect(res.status).not.toHaveBeenCalled();
    expect(createMapping).toHaveBeenCalledOnce();
  });
});
