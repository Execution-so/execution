import { describe, it, expect } from "vitest";
import { findSchemaViolations } from "./tool-input-check";

const schema = {
  type: "object",
  properties: {
    planId: { type: "string" },
    limit: { type: "integer" },
    status: { type: "string", enum: ["on_track", "at_risk"] },
    tags: { type: "array", items: { type: "string" } },
    filter: { type: "object", properties: { owner: { type: "string" } }, required: ["owner"] },
  },
  required: ["planId"],
} as const;

describe("findSchemaViolations", () => {
  it("returns nothing for a valid input", () => {
    expect(findSchemaViolations(schema, { planId: "p1", limit: 5, status: "at_risk", tags: ["a"], filter: { owner: "u1" } })).toEqual([]);
  });

  it("names a missing required key", () => {
    expect(findSchemaViolations(schema, { limit: 5 })).toEqual(["planId is required"]);
  });

  it("names a wrong type, and integer rejects a fraction", () => {
    expect(findSchemaViolations(schema, { planId: "p1", limit: "5" })).toEqual(["limit: expected integer, got string"]);
    expect(findSchemaViolations(schema, { planId: "p1", limit: 1.5 })).toEqual(["limit: expected integer, got number"]);
  });

  it("names a value outside the enum", () => {
    expect(findSchemaViolations(schema, { planId: "p1", status: "done" })).toEqual(["status: must be one of on_track, at_risk"]);
  });

  it("walks into arrays and nested objects", () => {
    expect(findSchemaViolations(schema, { planId: "p1", tags: ["a", 2] })).toEqual(["tags[1]: expected string, got number"]);
    expect(findSchemaViolations(schema, { planId: "p1", filter: {} })).toEqual(["filter.owner is required"]);
  });

  it("rejects a non-object input at the top", () => {
    expect(findSchemaViolations(schema, "p1")).toEqual(["input: expected object, got string"]);
  });

  it("fails open on shapes it does not understand", () => {
    // Composio-derived schemas: type arrays, nullable, anyOf, no type at all.
    const loose = {
      type: "object",
      properties: {
        a: { type: ["string", "null"] },
        b: { type: "string", nullable: true },
        c: { anyOf: [{ type: "string" }, { type: "number" }] },
        d: { description: "untyped" },
      },
    };
    expect(findSchemaViolations(loose, { a: null, b: null, c: { x: 1 }, d: [1] })).toEqual([]);
    expect(findSchemaViolations(loose, { a: 1 })).toEqual(["a: expected string, null, got number"]);
  });
});
