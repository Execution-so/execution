import { describe, it, expect } from "vitest";
import { groupByCategory, partitionCatalog } from "./integrations-partition";
import type { CatalogEntryWire } from "@shared/integration-catalog";

const e = (catalogKey: string, status: CatalogEntryWire["status"], connected = false): CatalogEntryWire =>
  ({ catalogKey, displayName: catalogKey, category: "engineering", status, logoUrl: null, capabilityBlurb: null, connected });

describe("partitionCatalog", () => {
  it("splits connected / recommended / browse and never double-counts", () => {
    const out = partitionCatalog([
      e("linear", "supported_now", true),   // connected
      e("jira", "supported_now"),            // recommended
      e("notion", "surface_integration"),    // browse
      e("stripe", "request_access"),         // dropped from default view
    ]);
    expect(out.connected.map((x) => x.catalogKey)).toEqual(["linear"]);
    expect(out.recommended.map((x) => x.catalogKey)).toEqual(["jira"]);
    expect(out.browse.map((x) => x.catalogKey)).toEqual(["notion"]);
    const all = [...out.connected, ...out.recommended, ...out.browse];
    expect(new Set(all.map((x) => x.catalogKey)).size).toBe(all.length); // no dupes
  });
});

describe("groupByCategory", () => {
  it("groups alphabetically with other last, keeps app order, and has no group for an empty category", () => {
    const in_ = (catalogKey: string, category: CatalogEntryWire["category"]) => ({ ...e(catalogKey, "surface_integration"), category });
    const out = groupByCategory([in_("zed", "other"), in_("airtable", "productivity"), in_("figma", "design"), in_("canva", "design")]);
    expect(out.map(([category, apps]) => [category, apps.map((x) => x.catalogKey)])).toEqual([
      ["design", ["figma", "canva"]],
      ["productivity", ["airtable"]],
      ["other", ["zed"]],
    ]);
  });
});
