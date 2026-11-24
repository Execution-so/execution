// Real database, read only: the five native rows are seeded at boot and in CI,
// and no suite removes them (see seed-native.test.ts).
import "dotenv/config";
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "crypto";

// The public copy ships edition-apps.public.ts as edition-apps.ts.
vi.mock("../../../edition-apps", () => import("../../../edition-apps.public"));

import { getIntegrationCatalogForWorkspace, getIntegrationCatalogCount } from "./catalog-store";
import { NATIVE_KEYS } from "./seed-native";

// fails_when=the free edition offers a tool it cannot connect, or a tile promises issue creation it does not have
describe("the free edition's catalog", () => {
  const everyNativeTool = { keys: NATIVE_KEYS };

  it("lists GitHub, Jira and Linear, and neither Slack nor ClickUp", async () => {
    expect(NATIVE_KEYS).toEqual(expect.arrayContaining(["slack", "clickup"]));
    const entries = await getIntegrationCatalogForWorkspace(randomUUID(), everyNativeTool);
    expect(entries.map((e) => e.catalogKey).sort()).toEqual(["github", "jira", "linear"]);
    // The count the page shows agrees with the list.
    expect(await getIntegrationCatalogCount(randomUUID(), everyNativeTool)).toBe(3);
  });

  it("says what Linear and Jira do here, which is search and progress, not creating issues", async () => {
    const entries = await getIntegrationCatalogForWorkspace(randomUUID(), everyNativeTool);
    for (const [key, name] of [["linear", "Linear"], ["jira", "Jira"]]) {
      const blurb = entries.find((e) => e.catalogKey === key)?.capabilityBlurb;
      expect(blurb).toBe(`Pace can search ${name} issues and read an initiative's progress from its linked project`);
    }
  });
});
