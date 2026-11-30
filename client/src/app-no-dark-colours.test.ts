import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { PATTERNS, scanFile } from "@/test/colour-guard";
import { isCloud } from "@/test/test-utils";

const ROOT = join(__dirname, "..", "..");
const CLIENT = join(ROOT, "client", "src");
const SKIP_DIRS = new Set(["pages/public", "components/public", "components/auth", "components/landing", "test"]);

/** The eleven screen files of spec section 3 (plus their sibling screens). */
export const SCREEN_FILES = [
  "pages/onboarding/Onboarding.tsx", "pages/onboarding/OnboardingConversation.tsx", "pages/onboarding/OnboardingConnect.tsx",
  "pages/onboarding/OnboardingProcessing.tsx", "pages/onboarding/OnboardingReading.tsx", "pages/onboarding/OnboardingReadingAuto.tsx",
  "pages/onboarding/OnboardingSuccess.tsx", "pages/dashboard/MomentumPage.tsx", "pages/dashboard/PlanList.tsx",
  "pages/dashboard/PlanDetail.tsx", "components/dashboard/KeyResultDetails.tsx", "pages/PaceChat.tsx", "pages/dashboard/Roadmap.tsx",
  "pages/dashboard/TeamDashboardPage.tsx", "pages/dashboard/Settings.tsx", "layouts/AppLayout.tsx",
  "pages/dashboard/Tasks.tsx", "components/tasks/TaskBoard.tsx", "components/tasks/TaskCard.tsx", "components/tasks/TaskList.tsx",
  "components/tasks/CycleHeader.tsx", "components/tasks/NewTaskDialog.tsx", "components/tasks/TaskStatusMenu.tsx",
  "pages/dashboard/TaskDetail.tsx", "components/tasks/TaskProperties.tsx", "components/tasks/TaskComments.tsx",
  "components/tasks/TaskPullRequests.tsx", "components/tasks/InitiativeTasks.tsx",
  // Paid screens: not in the public copy.
  ...(isCloud
    ? ["pages/DriftRadar.tsx", "pages/PaceActivity.tsx", "components/integrations/AgentActionHistory.tsx",
       "components/dashboard/OvernightCards.tsx", "pages/PaceMemory.tsx", "components/pace/WhereWereWe.tsx"]
    : []),
];

/** Vendor brand glyphs and recoloured chart literals only. May shrink, never grow, without a comment saying why. */
const ALLOW: Record<string, RegExp[]> = {
  "lib/design-tokens.ts": [/#[0-9A-F]{6}/],
  // The kit's token declarations, plus #000 in .marquee's mask-image, which is an alpha mask, not a colour.
  "styles/editorial.css": [/#[0-9A-F]{6}/, /#000/],
  // MomentumTrendCard.tsx, MergedVelocityTrendCard.tsx, KrProgressChart.tsx,
  // and AIUsageSettings.tsx (T9 charts) recoloured to reference tokens.*
  // directly - zero literal hexes left, so their ALLOW entries were removed
  // rather than kept empty.
  // Not a design colour: Recharts renders its own SVG defaults as the literal
  // stroke="#ccc" / stroke="#fff" attributes, and this shadcn primitive
  // targets those via CSS attribute selectors ([stroke='#ccc']) to override
  // them with kit tokens (stroke-border / stroke-transparent). The selector
  // has to match Recharts' hardcoded string, so the hex can't become a token.
  "components/pace/ConnectCard.tsx": [/#5E6AD2|#4A154B|#24292F|#0052CC|#635BFF/], // vendor glyphs
  // Vendor glyph: Slack's brand aubergine + pink for the bot icon tile.
  "components/settings/SlackBotSettings.tsx": [/#4A154B|#E01E5A/],
  // Vendor brand glyphs, verbatim: Slack's 4-colour mark, Jira blue, Linear's
  // gradient, Google Calendar's blue + white numeral. Replaces the prior
  // (unused) guessed set - these are the actual hexes the SVGs render.
  "components/dashboard/empty/IntegrationCard.tsx": [/#E01E5A|#36C5F0|#2EB67D|#ECB22E|#5E6AD2|#9DA0F1|#2684FF|#4285F4|#1A73E8|#fff\b/],
};

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(CLIENT, full).split(sep).join("/");
    if (statSync(full).isDirectory()) {
      if (SKIP_DIRS.has(rel)) continue;
      walk(full, out);
    } else if (/\.(tsx?|css)$/.test(name) && !/\.(test|spec|eval)\.tsx?$/.test(name)) {
      out.push(rel);
    }
  }
}

const files: string[] = [];
for (const d of ["pages", "components", "layouts", "lib", "hooks", "styles"]) walk(join(CLIENT, d), files);
files.push("index.css");

describe("app files use the editorial kit, not hard-coded dark colours (E7, E10, G6, G15)", () => {
  it.each(files)("%s", (file) => {
    const src = readFileSync(join(CLIENT, file), "utf8");
    const { hexes, utilities, ink4, unhintedStep, rgba } = scanFile(src, ALLOW[file] ?? []);
    expect(hexes, `hex colours in ${file}`).toEqual([]);
    expect(utilities, `palette utilities in ${file}`).toEqual([]);
    expect(ink4, `ink-4 on text in ${file}`).toEqual([]);
    expect(unhintedStep, `step size without the length: hint in ${file}`).toEqual([]);
    expect(rgba, `rgba() literals in ${file}`).toEqual([]);
    expect(src.match(PATTERNS.BG_HEX) ?? [], `bg-[#...] in ${file}`).toEqual([]);
    expect(src.match(PATTERNS.DATASET_THEME) ?? [], `theme writes in ${file}`).toEqual([]);
  });

  it.each(SCREEN_FILES)("%s uses real controls and no left border outside .pacecard", (file) => {
    const src = readFileSync(join(CLIENT, file), "utf8");
    expect(src.match(PATTERNS.SPAN_ONCLICK) ?? [], `span/div onClick in ${file}`).toEqual([]);
    // .pacecard draws its border in editorial.css, so a screen file never
    // needs one of its own. Counting mentions against .pacecard let a border
    // inside a .map() through as one mention for every row.
    expect(src.match(PATTERNS.LEFT_BORDER) ?? [], `left border outside .pacecard in ${file}`).toEqual([]);
  });
});
