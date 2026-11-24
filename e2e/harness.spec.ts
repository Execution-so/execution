import { expect, test } from "@playwright/test";

test.describe("e2e harness", () => {
  test("playwright is wired up", () => {
    expect(true).toBe(true);
  });
});
