// shared/integration-catalog.test.ts
import { describe, it, expect } from "vitest";
import { actionMappingSchema, supportedActionsSchema, jsonSchemaObjectSchema } from "./integration-catalog";

describe("actionMappingSchema", () => {
  const valid = {
    paceToolName: "search_hubspot_contacts",
    composioActionName: "HUBSPOT_SEARCH_CONTACTS",
    template: "searchRecords",
    description: "Search HubSpot contacts by name, email, company, or property",
    parallelSafe: true,
    requiresApproval: false,
  };

  it("accepts a well-formed action mapping", () => {
    expect(actionMappingSchema.parse(valid)).toEqual(valid);
  });

  it("rejects an unknown template value", () => {
    expect(() => actionMappingSchema.parse({ ...valid, template: "bogus" })).toThrow();
  });

  it("rejects a missing composioActionName", () => {
    const { composioActionName, ...rest } = valid;
    expect(() => actionMappingSchema.parse(rest)).toThrow();
  });

  it("supportedActionsSchema accepts an empty array and an array of mappings", () => {
    expect(supportedActionsSchema.parse([])).toEqual([]);
    expect(supportedActionsSchema.parse([valid])).toEqual([valid]);
  });
});

describe("actionMappingSchema.paramsSchema", () => {
  const base = {
    paceToolName: "linear_open_issues",
    composioActionName: "LINEAR_LIST_ISSUES",
    template: "searchRecords" as const,
    description: "List open Linear issues.",
    parallelSafe: true,
    requiresApproval: false,
  };

  it("accepts a mapping with no paramsSchema (backward compatible)", () => {
    expect(actionMappingSchema.parse(base)).toMatchObject({ paceToolName: "linear_open_issues" });
  });

  it("accepts a mapping with a valid JSON-Schema paramsSchema", () => {
    const withSchema = {
      ...base,
      paramsSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    };
    expect(actionMappingSchema.parse(withSchema).paramsSchema).toEqual(withSchema.paramsSchema);
  });

  it("rejects a paramsSchema whose type is not 'object'", () => {
    expect(() => actionMappingSchema.parse({ ...base, paramsSchema: { type: "string" } })).toThrow();
  });

  it("rejects a paramsSchema missing its properties record", () => {
    expect(() => actionMappingSchema.parse({ ...base, paramsSchema: { type: "object" } })).toThrow();
  });
});

describe("jsonSchemaObjectSchema", () => {
  it("accepts a minimal valid object schema", () => {
    expect(jsonSchemaObjectSchema.parse({ type: "object", properties: {} })).toBeTruthy();
  });

  it("requires type:'object'", () => {
    expect(() => jsonSchemaObjectSchema.parse({ properties: {} })).toThrow();
  });

  it("requires a properties record", () => {
    expect(() => jsonSchemaObjectSchema.parse({ type: "object" })).toThrow();
  });
});

describe("actionMappingSchema writeKind", () => {
  const base = {
    paceToolName: "x_create_y",
    composioActionName: "X_CREATE_Y",
    template: "createRecord" as const,
    description: "Create a Y.",
    parallelSafe: false,
    requiresApproval: true,
  };
  it("accepts writeKind: 'create'", () => {
    const r = actionMappingSchema.safeParse({ ...base, writeKind: "create" });
    expect(r.success).toBe(true);
  });
  it("treats writeKind as optional (reads omit it)", () => {
    const r = actionMappingSchema.safeParse({ ...base, requiresApproval: false });
    expect(r.success).toBe(true);
  });
  it("rejects an unknown writeKind value", () => {
    const r = actionMappingSchema.safeParse({ ...base, writeKind: "delete" });
    expect(r.success).toBe(false);
  });
});
