import { describe, it, expect, vi, beforeEach } from "vitest";

const rows: any[] = [];
const updateSet = vi.fn(() => ({ where: vi.fn(async () => {}) }));
vi.mock("../../db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }),
    update: () => ({ set: updateSet }),
  },
}));
vi.mock("../integrations/oauth-helpers", () => ({
  encryptCredentials: (c: Record<string, any>) => `enc:${JSON.stringify(c)}`,
  decryptCredentials: (s: string) => JSON.parse(s.slice(4)),
}));

import { readWorkspaceModelConfig, writeWorkspaceModelKey } from "./policy-store";

beforeEach(() => {
  rows.length = 0;
  updateSet.mockClear();
});

describe("readWorkspaceModelConfig", () => {
  it("returns nulls when workspace has no policy/key", async () => {
    rows.push({ modelPolicy: null, modelApiKeyEncrypted: null });
    const cfg = await readWorkspaceModelConfig("ws-1");
    expect(cfg).toEqual({ policy: null, byokProviderKey: null });
  });

  it("returns nulls when the workspace row does not exist", async () => {
    const cfg = await readWorkspaceModelConfig("ws-missing");
    expect(cfg).toEqual({ policy: null, byokProviderKey: null });
  });

  it("decrypts the key and parses the policy (unknown future fields tolerated)", async () => {
    rows.push({
      modelPolicy: { deploymentMode: "byok", someFutureField: true },
      modelApiKeyEncrypted: `enc:{"apiKey":"sk-byok"}`,
    });
    const cfg = await readWorkspaceModelConfig("ws-1");
    expect(cfg.byokProviderKey).toBe("sk-byok");
    expect(cfg.policy?.deploymentMode).toBe("byok"); // 8A: read-lenient
  });

  it("UNPARSEABLE non-null policy THROWS - fail closed, never guess the mode (8A)", async () => {
    rows.push({ modelPolicy: { provider: { kind: "nope" } }, modelApiKeyEncrypted: null });
    await expect(readWorkspaceModelConfig("ws-1")).rejects.toThrow(/model policy is unreadable/);
  });

  it("corrupt ciphertext yields a null key (the factory turns that into the loud error)", async () => {
    rows.push({ modelPolicy: { deploymentMode: "byok" }, modelApiKeyEncrypted: "not-decryptable" });
    const cfg = await readWorkspaceModelConfig("ws-1");
    expect(cfg.byokProviderKey).toBeNull();
    expect(cfg.policy?.deploymentMode).toBe("byok");
  });
});

describe("writeWorkspaceModelKey", () => {
  it("encrypts on set and nulls on clear", async () => {
    await writeWorkspaceModelKey("ws-1", "sk-new");
    expect(updateSet.mock.calls[0][0].modelApiKeyEncrypted).toBe(`enc:{"apiKey":"sk-new"}`);
    await writeWorkspaceModelKey("ws-1", null);
    expect(updateSet.mock.calls[1][0].modelApiKeyEncrypted).toBeNull();
  });
});
