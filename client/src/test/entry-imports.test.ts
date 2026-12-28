import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { isCloud } from "@/test/test-utils";

// protects=a public page never loads `@/edition` and the ~50 app blocks it imports (cold "/" 294 KB to 218 KB gzip, 2026-12-01);
// fails_when=any module the entry or a public page imports statically, at any depth, reaches client/src/edition.tsx.
const src = path.resolve(__dirname, "..");
const EDITION = path.join(src, "edition.tsx");
const PUBLIC_PAGES = ["not-found", "auth/Login", "auth/Signup", "auth/ForgotPassword", "auth/ResetPassword", "auth/VerifyEmail", "auth/AcceptInvitation", "SharedReport", "SharedRoadmap", "auth/GithubCallback", "auth/GoogleCallback", "PrivacyPosture"];
// The marketing site is paid (edition/paid-paths.txt), so the public copy has none of these files.
const MARKETING_PAGES = ["HomeRoute", "PricingPage", "FAQPage", "ContactPage", "AboutPage", "ProductPage", "IntegrationsPage", "PrivacyPolicyPage", "TermsOfServicePage", "public/Waitlist", "public/TheClosedLoop"];
const ROOTS = ["main.tsx", ...[...PUBLIC_PAGES, ...(isCloud ? MARKETING_PAGES : [])].map((page) => `pages/${page}.tsx`)];

/** The file a specifier points at, or null for a package. `import type` and `import()` are not static loads. */
function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(src, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) return base + ext;
  }
  return null;
}

function reachable(root: string): Set<string> {
  const seen = new Set<string>();
  const stack = [path.join(src, root)];
  const STATIC = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?["']([^"']+)["']/gm;
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, spec] of fs.readFileSync(file, "utf-8").matchAll(STATIC)) {
      const next = resolve(file, spec);
      if (next && /\.tsx?$/.test(next)) stack.push(next);
    }
  }
  return seen;
}

describe("the entry chunk and the public pages", () => {
  it.each(ROOTS)("%s never reaches edition.tsx through a static import", (root) => {
    const files = reachable(root);
    expect(files.size).toBeGreaterThan(1);
    expect(files.has(EDITION)).toBe(false);
  });

  it("the walk does find edition.tsx where it is meant to load", () => {
    expect(reachable("layouts/AppLayout.tsx").has(EDITION)).toBe(true);
  });
});
