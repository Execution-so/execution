import { BRAND } from "../../shared/brand";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BRAND_LITERAL_RE, DEFAULT_ALLOW_LIST, DEFAULT_SCAN_DIRS, NEW_BRAND_LITERAL_RE, STALE_DESIGN_DOC_REF_RE, findBrandLiterals, findNewBrandLiterals, findStaleDesignDocRefs } from "./brand-guard";
// `resolve` is used by the repo-wide test appended in Task 8.

let root: string;

function write(rel: string, content: string) {
  const p = join(root, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, content);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "brand-guard-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("BRAND_LITERAL_RE", () => {
  it.each([
    "Welcome to GetVelocity",
    "GetVelocity, Inc.",
    "https://getvelocity.ai/x",
    'alt="GetVelocity"',
    "~/.getvelocity",
  ])("matches the brand word standing alone: %s", (s) => {
    expect(BRAND_LITERAL_RE.test(s)).toBe(true);
  });

  it.each([
    "getVelocityHistory(workspaceId)",
    "getvelocity_priorities",
    "GETVELOCITY_API_KEY",
    "GetVelocity_Strategic_Drift_Master",
    "railway run --service getvelocitycursor",
    "getvelocity_test",
  ])("ignores identifiers that only contain the word: %s", (s) => {
    expect(BRAND_LITERAL_RE.test(s)).toBe(false);
  });
});

describe("findBrandLiterals", () => {
  it("reports file, line and text for every brand literal in the scanned dirs", () => {
    write("client/src/A.tsx", 'export const a = "Welcome to GetVelocity";\n');
    write("server/lib/b.ts", "// first line\nconst x = `${1} on GetVelocity`;\n");
    const hits = findBrandLiterals(root, { dirs: ["client/src", "server"], allow: [] });
    expect(hits).toEqual([
      'client/src/A.tsx:1: export const a = "Welcome to GetVelocity";',
      "server/lib/b.ts:2: const x = `${1} on GetVelocity`;",
    ]);
  });

  it("skips test, eval and spec files, server/scripts, node_modules and dist", () => {
    write("server/lib/c.test.ts", "GetVelocity");
    write("server/lib/c.eval.ts", "GetVelocity");
    write("server/lib/c.spec.tsx", "GetVelocity");
    write("server/scripts/seed.ts", "GetVelocity");
    write("server/node_modules/x/index.js", "GetVelocity");
    write("client/src/dist/bundle.js", "GetVelocity");
    write("server/lib/clean.ts", "const y = getVelocityHistory();\n");
    expect(findBrandLiterals(root, { dirs: ["client/src", "server"], allow: [] })).toEqual([]);
  });

  it("honours the allow-list by exact relative path", () => {
    write("shared/brand.ts", 'name: "GetVelocity"');
    write("shared/other.ts", 'name: "GetVelocity"');
    const hits = findBrandLiterals(root, { dirs: ["shared"], allow: ["shared/brand.ts"] });
    expect(hits).toEqual(['shared/other.ts:1: name: "GetVelocity"']);
  });

  it("only reads source-like files", () => {
    write("client/src/logo.png", "GetVelocity");
    write("client/src/notes.txt", "GetVelocity");
    write("client/src/page.html", "<title>GetVelocity</title>");
    const hits = findBrandLiterals(root, { dirs: ["client/src"], allow: [] });
    expect(hits).toEqual(["client/src/page.html:1: <title>GetVelocity</title>"]);
  });

  it("returns [] for a dir that does not exist", () => {
    expect(findBrandLiterals(root, { dirs: ["nope"], allow: [] })).toEqual([]);
  });
});

it("checks the preview against the shared brand and still catches extra or stale literals", () => {
  const bundle = "client/public/newhome/assets/index-fixture.js";
  const fields = `{name:"${BRAND.name}",base:"Execution",suffix:".so",email:"${BRAND.contactEmail}"}`;
  write(bundle, fields);
  expect(findBrandLiterals(root)).toEqual([]);
  expect(findNewBrandLiterals(root)).toEqual([]);
  write(bundle, fields.replace(BRAND.contactEmail, "obsolete@example.org"));
  expect(findNewBrandLiterals(root)).toHaveLength(1);
  write(bundle, fields.replace("email:", `legal:"${BRAND.legalName}",email:`));
  expect(findBrandLiterals(root)).toHaveLength(1);
  expect(findNewBrandLiterals(root)).toHaveLength(1);
  write(bundle, fields + '\n"GetVelocity"');
  write("client/public/newhome/index.html", `<title>${BRAND.name} · Archived homepage design</title>\n<p>Execution.so</p>`);
  expect(findBrandLiterals(root)).toHaveLength(1);
  expect(findNewBrandLiterals(root)).toHaveLength(1);
});

describe("repository", () => {
  it("has no brand literal outside shared/brand.ts and the allow-list (spec section 7)", () => {
    const repoRoot = resolve(__dirname, "..", "..");
    const hits = findBrandLiterals(repoRoot);
    expect(hits, `brand literals found:\n${hits.join("\n")}`).toEqual([]);
  });

  it("allow-lists the scanner itself, which must contain the regex literal", () => {
    expect(DEFAULT_ALLOW_LIST).toContain("server/lib/brand-guard.ts");
  });

  it("scans the whole client dir so client/index.html is covered", () => {
    expect(DEFAULT_SCAN_DIRS).toContain("client");
  });
});

// The flip (spec section 9 step 6): the NEW brand must also flow through shared/brand.ts.
// The scan is for the domain literal, not the bare word, because the hero copy says "Execution".
describe("NEW_BRAND_LITERAL_RE", () => {
  it.each(["execution.so", "Execution.so", "https://execution.so/pricing", "support@execution.so"])("matches %s", (s) => {
    expect(NEW_BRAND_LITERAL_RE.test(s)).toBe(true);
  });
  it.each(["Execution is where it dies", "executionso", "execution.software", "execution_so"])("does not match %s", (s) => {
    expect(NEW_BRAND_LITERAL_RE.test(s)).toBe(false);
  });
});

describe("findNewBrandLiterals", () => {
  it("reports a stray new-brand literal and honours the allow-list", () => {
    write("client/src/A.tsx", 'export const a = "Welcome to Execution.so";\n');
    write("shared/brand.ts", 'export const url = "https://execution.so";\n');
    const hits = findNewBrandLiterals(root, { dirs: ["client", "shared"], allow: ["shared/brand.ts"] });
    expect(hits).toEqual(['client/src/A.tsx:1: export const a = "Welcome to Execution.so";']);
  });

  it("finds nothing outside shared/brand.ts and the allow-list in this repository", () => {
    const repoRoot = resolve(__dirname, "..", "..");
    const hits = findNewBrandLiterals(repoRoot);
    expect(hits, `new-brand literals found:\n${hits.join("\n")}`).toEqual([]);
  });
});

// Rebrand phase 3 deleted DESIGN.md sections 1-8 (the old numbered doc). A
// "DESIGN.md §N" or "DESIGN.md section 2+" pointer in code now points at
// nothing; the live doc is 0.x plus one section 1.
describe("STALE_DESIGN_DOC_REF_RE", () => {
  it.each([
    "see DESIGN.md §8 do/don't",
    "per DESIGN.md §5.",
    "(DESIGN.md §1 / Atoms.tsx PILL_TONES)",
    "see DESIGN.md section 6",
  ])("matches a pointer at a deleted section: %s", (s) => {
    expect(STALE_DESIGN_DOC_REF_RE.test(s)).toBe(true);
  });

  it.each([
    "DESIGN.md section 1",
    "DESIGN.md 0.5 (`.pacecard`)",
    "(DESIGN.md 0.2)",
    "read DESIGN.md before UI work",
  ])("ignores a live pointer: %s", (s) => {
    expect(STALE_DESIGN_DOC_REF_RE.test(s)).toBe(false);
  });
});

describe("findStaleDesignDocRefs", () => {
  it("reports file, line and text for every stale pointer", () => {
    write("client/src/A.tsx", "// see DESIGN.md §8\nconst a = 1;\n");
    write("shared/b.ts", "/* DESIGN.md section 1 is fine */\n");
    const hits = findStaleDesignDocRefs(root, { dirs: ["client/src", "shared"], allow: [] });
    expect(hits).toEqual(["client/src/A.tsx:1: // see DESIGN.md §8"]);
  });

  it("finds no stale DESIGN.md pointer in this repository", () => {
    const repoRoot = resolve(__dirname, "..", "..");
    const hits = findStaleDesignDocRefs(repoRoot);
    expect(hits, `stale DESIGN.md pointers found:\n${hits.join("\n")}`).toEqual([]);
  });
});
