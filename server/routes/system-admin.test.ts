/**
 * Route-level tests for GET /api/system-admin/waitlist.
 *
 * Uses the same direct-handler-dispatch pattern as users.test.ts /
 * onboarding.test.ts — no supertest, mocks middleware + db.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// Middleware mocks
// ---------------------------------------------------------------------------

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1", email: "admin@test.com", fullName: "Admin", isSystemAdmin: true };
    next();
  },
  requireSystemAdmin: (_req: any, _res: any, next: any) => next(),
}));

// ---------------------------------------------------------------------------
// DB mock — mutable so individual tests can reshape it
// ---------------------------------------------------------------------------

const dbMocks = vi.hoisted(() => {
  // Default chain: select().from().where?().orderBy().limit().offset()
  const offsetFn = vi.fn().mockResolvedValue([]);
  const limitFn = vi.fn().mockReturnValue({ offset: offsetFn });
  const orderByFn = vi.fn().mockReturnValue({ limit: limitFn });
  const whereFn = vi.fn().mockReturnValue({ orderBy: orderByFn });
  const fromFn = vi.fn().mockReturnValue({ where: whereFn, orderBy: orderByFn });
  const selectFn = vi.fn().mockReturnValue({ from: fromFn });
  return {
    db: { select: selectFn },
    _offset: offsetFn,
    _limit: limitFn,
    _orderBy: orderByFn,
    _where: whereFn,
    _from: fromFn,
    _select: selectFn,
  };
});

vi.mock("../db", () => ({ db: dbMocks.db, pool: {} as any }));

// Stub storage — system-admin.ts imports various helpers from it
vi.mock("../storage", () => ({
  getPlatformStats: vi.fn().mockResolvedValue({}),
  getBetaApplicationStats: vi.fn().mockResolvedValue({}),
  getAllBetaApplications: vi.fn().mockResolvedValue([]),
  updateBetaApplication: vi.fn().mockResolvedValue(null),
  getAllPlatformUsers: vi.fn().mockResolvedValue([]),
  softDeleteUser: vi.fn().mockResolvedValue(undefined),
  getAllBetaFeedback: vi.fn().mockResolvedValue([]),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  getUser: vi.fn().mockResolvedValue(null),
}));

// Stub email
vi.mock("../lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../lib/email-templates", () => ({ renderBetaApprovalEmail: vi.fn().mockReturnValue("") }));

// Stub dynamic imports used by the tier endpoint (not under test here)
vi.mock("../lib/billing/trial-manager", () => ({ setWorkspaceTier: vi.fn() }));
vi.mock("../lib/billing/tier-config", () => ({ getTierConfig: vi.fn().mockReturnValue({ monthlyTokenBudget: 0 }) }));

// The catalog health read has its own real-DB test (catalog-health.test.ts).
const catalogHealth = vi.hoisted(() => ({ listCatalogHealth: vi.fn() }));
vi.mock("../lib/integrations/catalog/catalog-health", () => catalogHealth);

// Import AFTER mocks
import systemAdminRouter from "./system-admin";
import { BRAND_SLUG } from "@shared/brand";

// ---------------------------------------------------------------------------
// Dispatch helpers
// ---------------------------------------------------------------------------

function findHandlers(
  method: "get" | "patch" | "post" | "delete",
  path: string,
): Array<(req: any, res: any, next: any) => any> {
  const stack = (systemAdminRouter as any).stack as any[];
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
          () => { if (!nextCalled) resolve(); },
          (e: any) => { nextErr = e; resolve(); },
        );
      } else if (!nextCalled) {
        resolve();
      }
    });
    if (nextErr) throw nextErr;
    if (!nextCalled) return;
  }
}

function mockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// ---------------------------------------------------------------------------
// Tests: GET /waitlist
// ---------------------------------------------------------------------------

describe("GET /system-admin/waitlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Reset db.select to a fresh default chain that supports both the row-list
    // call (.where().orderBy().limit().offset()) and the count call (.where()).
    // We return different results based on the call index.
    let callCount = 0;
    dbMocks.db.select = vi.fn().mockImplementation(() => {
      callCount++;
      const current = callCount;
      return {
        from: () => ({
          where: (clause?: any) => ({
            orderBy: () => ({
              limit: () => ({
                offset: () =>
                  current === 1
                    ? Promise.resolve([
                        {
                          id: "w1",
                          email: "a@x.com",
                          emailLower: "a@x.com",
                          source: "home",
                          referer: null,
                          createdAt: new Date("2026-05-12"),
                        },
                      ])
                    : Promise.resolve([]),
              }),
            }),
            // count path (no orderBy/limit/offset)
            then: undefined,
          }),
          // count call: db.select({ count }).from(table).where(...)
          // returns a thenable directly after .where()
        }),
      };
    });
  });

  it("returns paginated rows and total", async () => {
    // Override with precise mocks for this test
    let call = 0;
    dbMocks.db.select = vi.fn().mockImplementation(() => {
      call++;
      if (call === 1) {
        // Row list query
        return {
          from: () => ({
            where: () => ({
              orderBy: () => ({
                limit: () => ({
                  offset: () =>
                    Promise.resolve([
                      {
                        id: "w1",
                        email: "a@x.com",
                        emailLower: "a@x.com",
                        source: "home",
                        referer: null,
                        createdAt: new Date("2026-05-12"),
                      },
                    ]),
                }),
              }),
            }),
          }),
        };
      } else {
        // Count query
        return {
          from: () => ({
            where: () => Promise.resolve([{ count: 1 }]),
          }),
        };
      }
    });

    const handlers = findHandlers("get", "/waitlist");
    const req: any = { query: { limit: "50", offset: "0", q: "" } };
    const res = mockRes();
    await runHandlerStack(handlers, req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: { rows: expect.any(Array), total: 1 },
    });

    const jsonArg = res.json.mock.calls[0][0].data;
    expect(jsonArg.rows).toHaveLength(1);
    expect(jsonArg.rows[0].email).toBe("a@x.com");
  });

  it("filters by case-insensitive email substring when q is set", async () => {
    const whereSpy = vi.fn().mockReturnValue(Promise.resolve([{ count: 0 }]));
    const whereSpyRows = vi.fn().mockReturnValue({
      orderBy: () => ({ limit: () => ({ offset: () => Promise.resolve([]) }) }),
    });

    let call = 0;
    dbMocks.db.select = vi.fn().mockImplementation(() => {
      call++;
      return {
        from: () => ({
          where: call === 1 ? whereSpyRows : whereSpy,
        }),
      };
    });

    const handlers = findHandlers("get", "/waitlist");
    const req: any = { query: { q: "Foo", limit: "50", offset: "0" } };
    const res = mockRes();
    await runHandlerStack(handlers, req, res);

    // Both the rows query and the count query should have received a WHERE clause
    expect(whereSpyRows).toHaveBeenCalled();
    const [rowWhereArg] = whereSpyRows.mock.calls[0];
    expect(rowWhereArg).toBeTruthy();

    expect(whereSpy).toHaveBeenCalled();
    const [countWhereArg] = whereSpy.mock.calls[0];
    expect(countWhereArg).toBeTruthy();
  });

  it("uses default limit=50 offset=0 when query params are absent", async () => {
    const offsetSpy = vi.fn().mockResolvedValue([]);
    const limitSpy = vi.fn().mockReturnValue({ offset: offsetSpy });

    let call = 0;
    dbMocks.db.select = vi.fn().mockImplementation(() => {
      call++;
      if (call === 1) {
        return {
          from: () => ({
            where: () => ({
              orderBy: () => ({ limit: limitSpy }),
            }),
          }),
        };
      }
      return {
        from: () => ({ where: () => Promise.resolve([{ count: 0 }]) }),
      };
    });

    const handlers = findHandlers("get", "/waitlist");
    const req: any = { query: {} };
    const res = mockRes();
    await runHandlerStack(handlers, req, res);

    expect(limitSpy).toHaveBeenCalledWith(50);
    expect(offsetSpy).toHaveBeenCalledWith(0);
  });

  it("clamps limit to 200 max", async () => {
    const offsetSpy = vi.fn().mockResolvedValue([]);
    const limitSpy = vi.fn().mockReturnValue({ offset: offsetSpy });

    let call = 0;
    dbMocks.db.select = vi.fn().mockImplementation(() => {
      call++;
      if (call === 1) {
        return {
          from: () => ({
            where: () => ({
              orderBy: () => ({ limit: limitSpy }),
            }),
          }),
        };
      }
      return {
        from: () => ({ where: () => Promise.resolve([{ count: 0 }]) }),
      };
    });

    const handlers = findHandlers("get", "/waitlist");
    const req: any = { query: { limit: "9999" } };
    const res = mockRes();
    await runHandlerStack(handlers, req, res);

    expect(limitSpy).toHaveBeenCalledWith(200);
  });
});

// ---------------------------------------------------------------------------
// Tests: GET /waitlist/export.csv
// ---------------------------------------------------------------------------

describe("GET /system-admin/waitlist/export.csv", () => {
  it("streams CSV with the right headers and rows", async () => {
    // First call returns 2 rows, second call (offset >= PAGE) returns []
    let callCount = 0;
    dbMocks.db.select = vi.fn().mockImplementation(() => {
      callCount++;
      const current = callCount;
      return {
        from: () => ({
          orderBy: () => ({
            limit: () => ({
              offset: () =>
                current === 1
                  ? Promise.resolve([
                      {
                        email: "a@x.com",
                        source: "home",
                        referer: "https://t.co",
                        createdAt: new Date("2026-05-12T12:00:00Z"),
                      },
                      {
                        email: "b@x.com",
                        source: "home",
                        referer: null,
                        createdAt: new Date("2026-05-12T12:01:00Z"),
                      },
                    ])
                  : Promise.resolve([]),
            }),
          }),
        }),
      };
    });

    const chunks: string[] = [];
    const handlers = findHandlers("get", "/waitlist/export.csv");
    const req: any = {};
    const res: any = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      write: vi.fn((chunk: string) => {
        chunks.push(chunk);
        return true;
      }),
      end: vi.fn(),
    };
    await runHandlerStack(handlers, req, res);

    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/csv");
    expect(res.setHeader).toHaveBeenCalledWith(
      "Content-Disposition",
      expect.stringMatching(
        new RegExp(`^attachment; filename="${BRAND_SLUG}-waitlist-\\d{4}-\\d{2}-\\d{2}\\.csv"$`),
      ),
    );
    const csv = chunks.join("");
    expect(csv.split("\n")[0]).toBe("email,source,referer,company,team_size,work_lives,created_at");
    expect(csv).toContain("a@x.com");
    expect(csv).toContain("b@x.com");
  });

  it("neutralises spreadsheet formulas in the free-text columns", async () => {
    // company and workLives are anonymous, unauthenticated free text. A leading
    // =, +, -, @, tab or CR makes Excel and Sheets execute the cell on open.
    let callCount = 0;
    dbMocks.db.select = vi.fn().mockImplementation(() => {
      callCount++;
      const current = callCount;
      return {
        from: () => ({
          orderBy: () => ({
            limit: () => ({
              offset: () =>
                current === 1
                  ? Promise.resolve([
                      {
                        email: "a@x.com",
                        source: "home",
                        referer: null,
                        details: {
                          company: '=HYPERLINK("x")',
                          teamSize: "11-30",
                          workLives: "@SUM(1)",
                        },
                        createdAt: new Date("2026-05-12T12:00:00Z"),
                      },
                      {
                        email: "b@x.com",
                        source: "home",
                        referer: null,
                        details: { company: "Acme Corp", teamSize: "1-10", workLives: "Linear" },
                        createdAt: new Date("2026-05-12T12:01:00Z"),
                      },
                    ])
                  : Promise.resolve([]),
            }),
          }),
        }),
      };
    });

    const chunks: string[] = [];
    const handlers = findHandlers("get", "/waitlist/export.csv");
    const res: any = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      write: vi.fn((chunk: string) => {
        chunks.push(chunk);
        return true;
      }),
      end: vi.fn(),
    };
    await runHandlerStack(handlers, {} as any, res);

    const lines = chunks.join("").split("\n");
    expect(lines[1]).toContain('"\'=HYPERLINK(""x"")"');
    expect(lines[1]).toContain("'@SUM(1)");
    // A plain value is untouched.
    expect(lines[2]).toContain(",Acme Corp,1-10,Linear,");
  });
});

// ---------------------------------------------------------------------------
// Tests: GET /catalog-health
// ---------------------------------------------------------------------------

describe("GET /system-admin/catalog-health", () => {
  it("answers the flagged catalog rows in the standard envelope", async () => {
    const rows = [
      { catalogKey: "google_drive", displayName: "Google Drive", healthIssue: "slug_collision", healthReason: "why", healthSince: new Date("2026-11-12T08:00:00Z") },
    ];
    catalogHealth.listCatalogHealth.mockResolvedValue(rows);
    const res = mockRes();
    await runHandlerStack(findHandlers("get", "/catalog-health"), {} as any, res);
    expect(res.json).toHaveBeenCalledWith({ success: true, data: rows });
  });

  it("answers 500 in the envelope when the read fails", async () => {
    catalogHealth.listCatalogHealth.mockRejectedValue(new Error("db down"));
    const res = mockRes();
    await runHandlerStack(findHandlers("get", "/catalog-health"), {} as any, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ success: false, error: "Failed to load catalog health" });
  });
});
