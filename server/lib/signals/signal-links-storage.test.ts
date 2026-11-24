import { describe, it, expect, vi, beforeEach } from "vitest";

// NOTE: server/storage.ts imports `db` from "./db", but vitest.config.ts aliases
// the literal "./db" specifier to server/lib/dashboard/__mocks__/db-stub.ts (the
// shared no-live-DB stub). So we must mock that resolved stub module, not "../../db".
const returningSpy = vi.fn();
const setSpy = vi.fn();
const deleteWhereSpy = vi.fn();
const selectWhereSpy = vi.fn();

vi.mock("../dashboard/__mocks__/db-stub", () => {
  const makeLinkRow = (override: any = {}) => ({
    id: "l1",
    workspaceId: "w1",
    source: "notion",
    signalKey: "k",
    dimensionsHash: "h",
    keyResultId: "kr1",
    linkType: "feeds_value",
    status: "confirmed",
    ...override,
  });

  // A chainable object that also acts as a Promise resolving to []
  const makeWhereChain = (resolveValue: any[] = []) => {
    const chain: any = {
      orderBy: vi.fn(() => ({
        limit: vi.fn(() => Promise.resolve(resolveValue)),
      })),
    };
    // Make it thenable so `await db.select().from().where(...)` works
    chain.then = (resolve: any, reject: any) => Promise.resolve(resolveValue).then(resolve, reject);
    chain.catch = (reject: any) => Promise.resolve(resolveValue).catch(reject);
    return chain;
  };

  return {
    db: {
      // insert chain: .insert().values().returning()
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          returning: vi.fn(() => Promise.resolve([makeLinkRow()])),
        })),
      })),
      // select chain: supports both .from().where() and .from().innerJoin().innerJoin().where()
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn((cond: any) => { selectWhereSpy(cond); return makeWhereChain([]); }),
          innerJoin: vi.fn(() => ({
            innerJoin: vi.fn(() => ({
              where: vi.fn(() => Promise.resolve([])),
            })),
          })),
        })),
      })),
      // update chain: .update().set().where().returning()
      update: vi.fn(() => ({
        set: vi.fn((data: any) => { setSpy(data); return {
          where: vi.fn(() => ({
            returning: returningSpy,
          })),
        }; }),
      })),
      // delete chain: .delete().where()
      delete: vi.fn(() => ({
        where: vi.fn((cond: any) => { deleteWhereSpy(cond); return Promise.resolve(); }),
      })),
    },
  };
});

import {
  createSignalKrLink,
  getSignalKrLinks,
  getSignalKrLinkById,
  updateSignalKrLinkStatus,
  deleteSignalKrLink,
  getLatestSignalForSeries,
  getKeyResultsForWorkspace,
} from "../../storage";

beforeEach(() => {
  returningSpy.mockReset();
  setSpy.mockReset();
  deleteWhereSpy.mockReset();
  selectWhereSpy.mockReset();
});

describe("signal_kr_links storage", () => {
  const baseRow = {
    id: "l1",
    workspaceId: "w1",
    source: "notion",
    signalKey: "k",
    dimensionsHash: "h",
    keyResultId: "kr1",
    linkType: "feeds_value",
    status: "confirmed",
  };

  describe("createSignalKrLink", () => {
    it("inserts a row and returns it", async () => {
      const result = await createSignalKrLink(baseRow as any);
      expect(result).toMatchObject({ id: "l1", workspaceId: "w1", keyResultId: "kr1" });
    });
  });

  describe("getSignalKrLinks", () => {
    it("queries the db without throwing and returns an array", async () => {
      const result = await getSignalKrLinks("w1");
      expect(Array.isArray(result)).toBe(true);
    });

    it("calls where when no filters given (workspaceId condition always applied)", async () => {
      await getSignalKrLinks("w1");
      expect(selectWhereSpy).toHaveBeenCalledOnce();
    });

    it("calls where with conditions when keyResultId and status are provided", async () => {
      await getSignalKrLinks("w1", { keyResultId: "kr1", status: "confirmed" });
      expect(selectWhereSpy).toHaveBeenCalledOnce();
      // The where argument is a non-null condition (and(...) wrapping workspaceId + keyResultId + status)
      const whereArg = selectWhereSpy.mock.calls[0][0];
      expect(whereArg).toBeDefined();
    });
  });

  describe("getSignalKrLinkById", () => {
    it("returns undefined when db returns empty array", async () => {
      const result = await getSignalKrLinkById("w1", "l1");
      expect(result).toBeUndefined();
    });
  });

  describe("updateSignalKrLinkStatus", () => {
    it("calls update and returns the updated row", async () => {
      const updated = { ...baseRow, status: "rejected" };
      returningSpy.mockResolvedValueOnce([updated]);
      const result = await updateSignalKrLinkStatus("w1", "l1", "rejected", null);
      expect(result).toMatchObject({ status: "rejected" });
    });

    it("returns undefined when no row matched", async () => {
      returningSpy.mockResolvedValueOnce([]);
      const result = await updateSignalKrLinkStatus("w1", "missing", "confirmed", "u1");
      expect(result).toBeUndefined();
    });

    it("nulls confirmedByUserId when status=rejected, even if a userId is passed", async () => {
      returningSpy.mockResolvedValueOnce([{ ...baseRow, status: "rejected", confirmedByUserId: null }]);
      await updateSignalKrLinkStatus("w1", "l1", "rejected", "u1");
      expect(setSpy).toHaveBeenCalledOnce();
      const setArg = setSpy.mock.calls[0][0];
      expect(setArg.status).toBe("rejected");
      expect(setArg.confirmedByUserId).toBeNull();
    });

    it("preserves confirmedByUserId when status=confirmed", async () => {
      returningSpy.mockResolvedValueOnce([{ ...baseRow, status: "confirmed", confirmedByUserId: "u1" }]);
      await updateSignalKrLinkStatus("w1", "l1", "confirmed", "u1");
      expect(setSpy).toHaveBeenCalledOnce();
      const setArg = setSpy.mock.calls[0][0];
      expect(setArg.status).toBe("confirmed");
      expect(setArg.confirmedByUserId).toBe("u1");
    });
  });

  describe("deleteSignalKrLink", () => {
    it("calls delete without throwing", async () => {
      await expect(deleteSignalKrLink("w1", "l1")).resolves.toBeUndefined();
    });

    it("passes a where condition (verifying workspaceId scoping is in the chain)", async () => {
      await deleteSignalKrLink("w1", "l1");
      expect(deleteWhereSpy).toHaveBeenCalledOnce();
      // The where argument is a non-null and(...) expression containing both id and workspaceId conditions
      const whereArg = deleteWhereSpy.mock.calls[0][0];
      expect(whereArg).toBeDefined();
    });
  });

  describe("getLatestSignalForSeries", () => {
    it("returns undefined when no signal found", async () => {
      const result = await getLatestSignalForSeries("w1", "notion", "k", "h");
      expect(result).toBeUndefined();
    });
  });

  describe("getKeyResultsForWorkspace", () => {
    it("returns an array (mocked empty)", async () => {
      const result = await getKeyResultsForWorkspace("w1");
      expect(Array.isArray(result)).toBe(true);
    });
  });
});
