import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { isCloud } from "@/test/test-utils";

describe("get_current_focus route-patterns sync", () => {
  const repoRoot = path.resolve(__dirname, "../../../");
  // Routes live in App.tsx and, for paid pages, in the edition file.
  const appTsx = ["client/src/App.tsx", "client/src/edition-shell.tsx"]
    .map((f) => fs.readFileSync(path.join(repoRoot, f), "utf-8"))
    .join("\n");
  const serverPatterns = fs.readFileSync(
    path.join(repoRoot, "server/lib/pace/route-patterns.ts"),
    "utf-8",
  );

  it("server route-patterns includes /plans/, /initiatives/, /strategy-rooms/", () => {
    // Regex patterns escape forward slashes (\/plans\/), so test for the
    // path segment names rather than the literal slash-wrapped form.
    expect(serverPatterns).toMatch(/\\\/plans\\\//);
    expect(serverPatterns).toMatch(/\\\/initiatives\\\//);
    expect(serverPatterns).toMatch(/\\\/strategy-rooms\\\//);
  });

  it("all client entity-detail routes have a server-side pattern entry", () => {
    const routeMatches = [...appTsx.matchAll(/<(?:App)?Route\s+path="(\/[^"]+\/:[^"/]+)"/g)];
    const clientPaths = routeMatches.map((m) => m[1]);

    // App pages are routed through AppRoute (layouts/AppRoute.tsx), the rest through Route.
    // Strategy Rooms are paid, so the public copy has no room route.
    const expected = ["/plans/:id", "/initiatives/:id", "/roadmap/:id", ...(isCloud ? ["/strategy-rooms/:roomId"] : [])];
    // /tasks/:key: Pace reads tasks through its own tools; get_current_focus has no task kind.
    const skipped = ["/invitations/:token", "/tasks/:key"];

    for (const expectedPath of expected) {
      expect(clientPaths).toContain(expectedPath);
    }

    const unexpected = clientPaths.filter((p) => !expected.includes(p) && !skipped.includes(p));
    expect(
      unexpected,
      `Unhandled entity-detail routes in App.tsx. Add to server/lib/pace/route-patterns.ts and the 'expected' list here, or add to 'skipped': ${unexpected.join(", ")}`,
    ).toEqual([]);
  });
});
