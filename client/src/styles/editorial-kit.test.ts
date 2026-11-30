import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(__dirname, "editorial.css"), "utf8");
const S = 'html\\[data-theme="editorial"\\]';

describe("editorial.css app defaults and scoping (T4, E13.2, G7, G8)", () => {
  it("scopes the public display rules under .editorial", () => {
    expect(css).toMatch(new RegExp(`${S} \\.editorial h1\\{font:400 var\\(--step-5\\)`));
    expect(css).toMatch(new RegExp(`${S} \\.editorial p\\{margin:0;color:var\\(--ink-2\\);max-width:var\\(--measure\\)\\}`));
    expect(css).toMatch(new RegExp(`${S} \\.editorial a\\{color:var\\(--ink-1\\)`));
    expect(css).not.toMatch(new RegExp(`${S} h1\\{font:400 var\\(--step-5\\)`));
  });
  it("gives the app serif page titles at step-3 and plain paragraphs", () => {
    expect(css).toMatch(new RegExp(`${S} h1\\{font:400 var\\(--step-3\\)/1\\.1 var\\(--serif\\)`));
    expect(css).toMatch(new RegExp(`${S} p\\{margin:0\\}`));
  });
  it("styles seg children, not spans only", () => {
    expect(css).toMatch(new RegExp(`${S} \\.seg > \\*\\{`));
    expect(css).not.toMatch(new RegExp(`${S} \\.seg span\\{`));
  });

  it("never wraps a seg label", () => {
    // "Velocity Blockers" broke onto two lines inside its pill in the Drift
    // Radar topbar at 393; a segmented control's labels are one line each.
    expect(css).toMatch(new RegExp(`${S} \\.seg > \\*\\{[^}]*white-space:nowrap`));
  });
  it("extends the coarse-pointer 44px rule to app controls", () => {
    const coarse = css.slice(css.indexOf("@media (pointer: coarse)"));
    for (const sel of [".navitem", ".iconbtn", ".seg > *", ".rowaction", ".gantt > button"]) {
      expect(coarse).toContain(sel);
    }
  });
  it.each([".kpi .u", ".wsrow", ".nudge", ".rulehead", ".tbl", ".fab", ".scrim", ".pacecard", ".tbl-sticky"])(
    "defines %s",
    (cls) => {
      expect(css).toContain(`${'html[data-theme="editorial"]'} ${cls}{`);
    },
  );
  it("keeps the chrome .body padding out of the nudge card", () => {
    // .nudge .body shares its class name with the page-body rule
    // (padding:24px 22px). Without a reset the card's text indents 22px and,
    // in WebKit, the clamped lines 3 and 4 show through the 24px bottom
    // padding (Sohaib's phone walk, 2026-09-03).
    expect(css).toMatch(new RegExp(`${S} \\.nudge \\.body\\{[^}]*padding:0[;}]`));
  });
  it("rules the drawer's scrolling nav off the pinned nudge and user row", () => {
    // On a phone the nav scrolls and its bottom edge cuts a nav item right
    // above the nudge card, which reads as the card covering the list.
    expect(css).toMatch(new RegExp(`${S} \\.side > nav\\{[^}]*border-bottom:1px solid var\\(--rule\\)`));
  });
  it("lets .rulehead wrap so its actions drop under the heading on phones", () => {
    // Three btn-sm actions next to a nowrap h2 measured 424px wide at 393
    // (plan detail); the hairline ::after is flex-basis 0 so it never
    // holds the line open.
    expect(css).toMatch(new RegExp(`${S} \\.rulehead\\{[^}]*flex-wrap:wrap`));
  });
  it("styles a .rulehead h3 like its h2, for side panel sections under the panel's h2", () => {
    expect(css).toMatch(new RegExp(`${S} \\.rulehead :is\\(h2,h3\\)\\{font:500 12px/1 var\\(--mono\\)`));
  });
  it("keeps content links accented inside main with a visited colour", () => {
    expect(css).toMatch(new RegExp(`${S} main \\.content a\\{color:var\\(--ed-accent\\)`));
    expect(css).toMatch(new RegExp(`${S} main \\.content a:visited\\{color:var\\(--link-visited\\)`));
  });
});

describe("editorial.css button-styled anchors in the public shell", () => {
  // Sohaib's 1360 walk, 2026-09-06: every "Request access" on the home page
  // rendered ink text on the ink fill. `.editorial a{color:var(--ink-1)}` and
  // `.editorial main a:visited` outweigh `.btn-ink`, and `.editorial a:hover`
  // underlines the button. The exemption must beat all three states.
  const A = `${S} \\.editorial a`;
  it.each([
    ["btn-ink", "--ink-on"],
    ["btn-accent", "--ink-on"],
    ["btn-line", "--ink-1"],
  ])("keeps a.%s text on %s in every link state", (cls, tokenName) => {
    for (const state of ["", ":hover", ":visited"]) {
      expect(css).toMatch(new RegExp(`${A}\\.${cls}${state}[^{]*\\{color:var\\(${tokenName}\\)\\}`));
    }
  });
  it("never underlines a button-styled anchor", () => {
    for (const state of ["", ":hover", ":visited"]) {
      expect(css).toMatch(new RegExp(`${A}\\.btn${state}[^{]*\\{text-decoration:none\\}`));
    }
  });
});
