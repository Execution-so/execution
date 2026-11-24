import { describe, it, expect, vi } from "vitest";

// invite-team-member tool (reachable via tools/index) transitively imports
// server/lib/auth.ts which has a boot guard requiring JWT_SECRET. Stub it so
// the tool-loop unit tests can run without any env vars.
vi.mock("../auth", () => ({
  generateInvitationToken: vi.fn(() => "tok_stub"),
  getInvitationExpiry: vi.fn(() => new Date("2026-12-31T00:00:00.000Z")),
}));

import { schemasForToolNames } from "./tool-loop";
import type { AnyPaceTool } from "./tools/types";

it("schemasForToolNames resolves a dynamic tool NOT in the static paceTools array", () => {
  const dynamic: AnyPaceTool = {
    name: "hubspot_create_deal",
    description: "d",
    inputSchema: { type: "object", properties: {} },
    handler: async () => ({}),
  };
  const schemas = schemasForToolNames(["hubspot_create_deal"], [dynamic]);
  expect(schemas).toHaveLength(1);
  expect(schemas[0].name).toBe("hubspot_create_deal");
});
