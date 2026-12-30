import { expect, it } from "vitest";
import { sonnetRequest } from "./provider";
const request = {
  model: "claude-sonnet-5-6",
  messages: [],
  max_tokens: 4096,
  system: "Read the profile.",
  tool_choice: { type: "tool" as const, name: "submit_profile" },
  temperature: 0,
  thinking: { type: "enabled" as const, budget_tokens: 1024 },
};
it("uses adaptive thinking and prompts for the named tool on Sonnet 5.6", () => {
  const body = sonnetRequest(request);
  expect(body.thinking).toBeUndefined();
  expect(body.temperature).toBeUndefined();
  expect(body.system).toContain("submit_profile");
  expect(body.tool_choice?.type).toBe("auto");
});
it("preserves explicit legacy model requests", () => {
  const legacy = { ...request, model: "claude-sonnet-4-6" };
  expect(sonnetRequest(legacy)).toBe(legacy);
});
