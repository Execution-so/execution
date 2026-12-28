/**
 * Finds the brand word used as copy (standing alone) in source files, so the
 * rebrand can prove that every user-facing brand literal goes through
 * shared/brand.ts. Identifiers that merely contain the word
 * (getVelocityHistory, getvelocity_priorities, GETVELOCITY_API_KEY,
 * getvelocitycursor) are not matches: the word must not be followed by a
 * letter, digit or underscore.
 */
import { BRAND, BRAND_DOMAIN } from "../../shared/brand";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const BRAND_LITERAL_RE = /getvelocity(?![a-z0-9_])/i;

/**
 * The flip (spec section 9 step 6): the NEW brand must flow through
 * shared/brand.ts too. The scan is for the domain literal, not the bare word,
 * because the hero copy legitimately says "Execution".
 */
export const NEW_BRAND_LITERAL_RE = /execution\.so(?![a-z0-9_])/i;

export const DEFAULT_SCAN_DIRS = ["client", "server", "shared"];

/** Exact repo-relative paths that may keep the literal (spec section 7). */
export const DEFAULT_ALLOW_LIST = [
  "shared/brand.ts",
  "server/lib/integrations/oauth-helpers.ts", // crypto salt, never change
  "server/lib/control-plane/cli.ts", // ~/.getvelocity config dir, CLI contract
  "server/lib/control-plane/mcp-server.ts", // MCP server name, contract
  "client/index.html", // static HTML, edited at the flip
  "server/lib/brand-guard.ts", // defines the regex and this list
];

const SKIP_DIR_NAMES = new Set(["node_modules", "dist"]);
const SKIP_DIRS = new Set(["server/scripts"]);
const SKIP_FILE_RE = /\.(test|spec|eval)\.[cm]?[jt]sx?$/;
const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|html|css|json|md)$/;

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

function walk(root: string, dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = toPosix(relative(root, full));
    if (statSync(full).isDirectory()) {
      if (SKIP_DIR_NAMES.has(name) || SKIP_DIRS.has(rel)) continue;
      walk(root, full, out);
      continue;
    }
    if (SKIP_FILE_RE.test(name) || !SOURCE_FILE_RE.test(name)) continue;
    out.push(full);
  }
}

type ScanOptions = { dirs?: string[]; allow?: string[] };

/** Old brand word used as copy, outside the allow-list. */
export function findBrandLiterals(rootDir: string, options: ScanOptions = {}): string[] {
  return scan(rootDir, BRAND_LITERAL_RE, options);
}

/** New brand domain literal outside shared/brand.ts and the allow-list. */
export function findNewBrandLiterals(rootDir: string, options: ScanOptions = {}): string[] {
  return scan(rootDir, NEW_BRAND_LITERAL_RE, options);
}

// The standalone preview is prebuilt and cannot import the app module.
// Match only its exact brand fields, leaving all other copy under the guard.
function withoutPreviewBrand(file: string, source: string): string {
  if (file === "client/public/newhome/index.html") {
    const title = `${BRAND.name} · Archived homepage design`;
    const visit = `Visit ${BRAND_DOMAIN} for current features, pricing and access.`;
    return source.replace(`<title>${title}</title>`, "<title></title>")
      .replace(`property="og:title" content="${title}"`, 'property="og:title" content=""')
      .replace(`name="description" content="An earlier design preview. ${visit}"`, 'name="description" content=""')
      .replace(`property="og:description" content="${visit}"`, 'property="og:description" content=""')
      .replace(`<!-- The ${BRAND_DOMAIN} type:`, "<!-- The type:");
  }
  if (/^client\/public\/newhome\/assets\/index-[\w-]+\.js$/.test(file)) {
    return source.replace(`{name:"${BRAND.name}",base:"Execution",suffix:".so",email:"${BRAND.contactEmail}"}`, "{}");
  }
  return source;
}

function scan(rootDir: string, re: RegExp, options: ScanOptions): string[] {
  const dirs = options.dirs ?? DEFAULT_SCAN_DIRS;
  const allow = new Set(options.allow ?? DEFAULT_ALLOW_LIST);
  const files: string[] = [];
  for (const d of dirs) {
    const abs = join(rootDir, d);
    if (existsSync(abs)) walk(rootDir, abs, files);
  }
  const hits: string[] = [];
  for (const file of files) {
    const rel = toPosix(relative(rootDir, file));
    if (allow.has(rel)) continue;
    const lines = withoutPreviewBrand(rel, readFileSync(file, "utf8")).split("\n");
    lines.forEach((line, i) => {
      if (re.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  return hits.sort();
}

/**
 * Rebrand phase 3 deleted DESIGN.md's old numbered sections 1-8. The live doc
 * is 0.x plus one section 1, so any "§N" pointer, or "section 2" and up, is a
 * pointer at nothing.
 */
export const STALE_DESIGN_DOC_REF_RE = /DESIGN\.md\s*(§|section\s+[2-9])/;

/** Code comments still citing a deleted DESIGN.md section. */
export function findStaleDesignDocRefs(rootDir: string, options: ScanOptions = {}): string[] {
  return scan(rootDir, STALE_DESIGN_DOC_REF_RE, options);
}
