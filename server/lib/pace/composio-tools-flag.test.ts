import { describe, it, expect, afterEach } from "vitest";
import { isComposioToolsEnabled } from "./composio-tools-flag";

describe("isComposioToolsEnabled", () => {
  const prev = process.env.PACE_COMPOSIO_TOOLS_ENABLED;
  afterEach(() => { process.env.PACE_COMPOSIO_TOOLS_ENABLED = prev; });

  it("is false by default", () => {
    delete process.env.PACE_COMPOSIO_TOOLS_ENABLED;
    expect(isComposioToolsEnabled()).toBe(false);
  });
  it("is true only for the exact string 'true'", () => {
    process.env.PACE_COMPOSIO_TOOLS_ENABLED = "true";
    expect(isComposioToolsEnabled()).toBe(true);
    process.env.PACE_COMPOSIO_TOOLS_ENABLED = "1";
    expect(isComposioToolsEnabled()).toBe(false);
  });
});
