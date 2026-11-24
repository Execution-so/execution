/**
 * Bug G — SSE multi-char render corruption.
 *
 * Server-side layers already verified clean (DB `pulse_messages.content` for
 * message `d4d04cbf-f679-4dce-b875-e90331fc4647` contains the full unmangled
 * text). Bug must live between DB read and rendered DOM.
 *
 * This test isolates the `formatContent` markdown→JSX transform. If the
 * rendered DOM `textContent` includes every corruption signature intact,
 * `formatContent` is innocent and the bug lives further out (CSS, browser
 * copy/paste, clipboard extension). If textContent shows the corruption,
 * the bug is right here.
 */
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  cleanMessageForDisplay,
  formatAssistantContent,
  formatContent,
  formatContentWithCitations,
} from "./PaceChatMessages";

const CORRUPTION_SIGNATURES = [
  "consulting clients",
  "Status | Current | Target",
  "30-second status",
  "Send Slack reminders",
  "limited",
];

// The rendered-DOM variant. formatContent now turns a markdown pipe table
// into a real table, so the header row's textContent is its three cell texts
// with the pipes gone. Same guarantee as before (in order, nothing dropped),
// stated in the shape the DOM actually has.
const DOM_CORRUPTION_SIGNATURES = CORRUPTION_SIGNATURES.map((s) =>
  s === "Status | Current | Target" ? "StatusCurrentTarget" : s,
);

const REALISTIC_DIAGNOSTIC = `Quick read on the **2026 annual strategy** plan.

**Top risk:** the customer-success arm is running on a 30-second status loop with no scheduled cadence. Two consulting clients have already pinged about delayed reporting — Send Slack reminders to the owners.

## Key results snapshot

| Status | Current | Target |
| --- | --- | --- |
| at_risk | 42 | 100 |
| on_track | 70 | 80 |

**Drivers:**
- Three KRs have limited visibility because their integrations stopped syncing
- One initiative is blocked on a vendor decision
- Two check-ins are overdue by more than 14 days

**Proposed next moves:**
🎯 Reassign owner on the blocked initiative
⚠️ Refresh the Jira sync token before next standup
📊 Pull a comparison snapshot vs Q1 baseline

Want me to draft the Slack nudges?`;

describe("Bug G — formatContent corruption check", () => {
  it("preserves every corruption signature in cleanMessageForDisplay output", () => {
    // First layer of suspicion: the regex-based cleanup. UUIDs and code
    // fences. Neither should ever match English prose, but verify.
    const cleaned = cleanMessageForDisplay(REALISTIC_DIAGNOSTIC);
    for (const signature of CORRUPTION_SIGNATURES) {
      expect(cleaned, `signature dropped during cleanMessageForDisplay: "${signature}"`).toContain(
        signature,
      );
    }
  });

  it("preserves every corruption signature in rendered DOM textContent", () => {
    const { container } = render(<div>{formatContent(REALISTIC_DIAGNOSTIC)}</div>);
    const rendered = container.textContent ?? "";

    for (const signature of DOM_CORRUPTION_SIGNATURES) {
      expect(rendered, `signature dropped during formatContent JSX render: "${signature}"`).toContain(
        signature,
      );
    }
  });

  it("preserves the corrupted shortcuts the user reported as observed output", () => {
    // Belt-and-braces: assert the rendered DOM does NOT contain the known
    // corrupted forms. If any of these appear, something in our transform
    // chain emitted them.
    const { container } = render(<div>{formatContent(REALISTIC_DIAGNOSTIC)}</div>);
    const rendered = container.textContent ?? "";

    const observedCorruptions = ["coents", "Staet", "30-setus", "Sd Slack", "liet"];
    for (const corruption of observedCorruptions) {
      expect(rendered, `unexpected corrupted form rendered: "${corruption}"`).not.toContain(
        corruption,
      );
    }
  });

  it("renders short inputs containing the exact corruption signatures intact", () => {
    // Smallest-possible reproduction. If a single short string fails here,
    // the bug is deterministic and localized in formatContent.
    for (const signature of CORRUPTION_SIGNATURES) {
      const { container } = render(<div>{formatContent(signature)}</div>);
      expect(container.textContent ?? "").toContain(signature);
    }
  });

  it("preserves signatures inside a 10k+ char message that mirrors prod payload size", () => {
    // The corrupted prod message (`d4d04cbf-f679-4dce-b875-e90331fc4647`) was
    // 10985 chars. Rules out length-dependent transform bugs by stuffing the
    // diagnostic block ~25x and asserting the signatures still survive.
    const long = Array.from({ length: 25 }, () => REALISTIC_DIAGNOSTIC).join("\n\n");
    expect(long.length).toBeGreaterThan(10000);

    const { container } = render(<div>{formatContent(long)}</div>);
    const rendered = container.textContent ?? "";

    for (const signature of DOM_CORRUPTION_SIGNATURES) {
      expect(rendered, `signature dropped at scale: "${signature}"`).toContain(signature);
    }
  });
});

/**
 * The chat system prompt tells Pace to "Output markdown only" and to use
 * markdown table syntax, but formatContent only ever understood **bold**,
 * "- " bullets and newlines. A live Haiku reply on 2026-09-06 rendered
 * "## Your Key Results Summary" and a full "| KR | Current | Target |" table
 * as literal syntax in the bubble. These cases pin the subset the prompt
 * promises: headings, pipe tables, numbered lists and inline code.
 */
describe("formatContent - the markdown subset the prompt promises", () => {
  it("renders '## Heading' as a heading element, not literal hashes", () => {
    const { container } = render(<div>{formatContent("## Your Key Results Summary")}</div>);
    const heading = container.querySelector("h4");
    expect(heading?.textContent).toBe("Your Key Results Summary");
    expect(container.textContent).not.toContain("##");
  });

  it("renders '### Heading' the same way", () => {
    const { container } = render(<div>{formatContent("### Next steps")}</div>);
    expect(container.querySelector("h4")?.textContent).toBe("Next steps");
    expect(container.textContent).not.toContain("###");
  });

  it("renders a pipe table as a real table on the kit, with no pipes left over", () => {
    const md = [
      "| KR | Current | Target |",
      "| --- | --- | --- |",
      "| Increase ARPU from $5 to $7 | $5 | $7 |",
      "| Grow MRR from $8K to $13.6K | $8K | $13.6K |",
    ].join("\n");
    const { container } = render(<div>{formatContent(md)}</div>);
    const table = container.querySelector("table");
    expect(table).toBeTruthy();
    expect(table?.closest(".tbl")).toBeTruthy();
    const headers = Array.from(container.querySelectorAll("th")).map((t) => t.textContent);
    expect(headers).toEqual(["KR", "Current", "Target"]);
    const firstRow = Array.from(container.querySelectorAll("tbody tr"))[0];
    expect(Array.from(firstRow.querySelectorAll("td")).map((t) => t.textContent)).toEqual([
      "Increase ARPU from $5 to $7",
      "$5",
      "$7",
    ]);
    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
    // The separator row is structure, never a body row, and no raw pipe survives.
    expect(container.textContent).not.toContain("|");
    expect(container.textContent).not.toContain("---");
  });

  it("keeps bold inside a table cell", () => {
    const md = ["| KR | State |", "| --- | --- |", "| ARPU | **behind** |"].join("\n");
    const { container } = render(<div>{formatContent(md)}</div>);
    expect(container.querySelector("td strong")?.textContent).toBe("behind");
    expect(container.textContent).not.toContain("**");
  });

  it("renders a numbered list item as its own indented block", () => {
    const { container } = render(<div>{formatContent("1. Refresh the Jira token\n2. Ping the owner")}</div>);
    const blocks = Array.from(container.querySelectorAll("span.block")).map((s) => s.textContent);
    expect(blocks).toContain("1. Refresh the Jira token");
    expect(blocks).toContain("2. Ping the owner");
  });

  it("renders inline `code` as a code element", () => {
    const { container } = render(<div>{formatContent("Run `npm run check` first.")}</div>);
    expect(container.querySelector("code")?.textContent).toBe("npm run check");
    expect(container.textContent).not.toContain("`");
  });

  it("still renders **bold**, '- ' bullets and blank-line paragraphs", () => {
    const { container } = render(
      <div>{formatContent("**Top risk:** churn\n\n- One KR is behind\n- Two check-ins are overdue")}</div>,
    );
    expect(container.querySelector("strong")?.textContent).toBe("Top risk:");
    const blocks = Array.from(container.querySelectorAll("span.block")).map((s) => s.textContent);
    expect(blocks).toContain("- One KR is behind");
    expect(blocks).toContain("- Two check-ins are overdue");
  });

  it("renders a '---' horizontal rule as a rule, not as three literal hyphens", () => {
    // Live Pace put one between its prose and its table (probe 2026-09-06).
    const { container } = render(<div>{formatContent("Above\n\n---\n\nBelow")}</div>);
    expect(container.querySelector("hr")).toBeTruthy();
    expect(container.textContent).not.toContain("---");
    expect(container.textContent).toContain("Above");
    expect(container.textContent).toContain("Below");
  });

  it("does not mistake a table separator row for a horizontal rule", () => {
    const md = ["| KR | State |", "| --- | --- |", "| ARPU | behind |"].join("\n");
    const { container } = render(<div>{formatContent(md)}</div>);
    expect(container.querySelector("hr")).toBeNull();
    expect(container.querySelector("table")).toBeTruthy();
  });

  it("leaves a lone pipe in prose alone (not every pipe is a table)", () => {
    const { container } = render(<div>{formatContent("Use a | to separate them.")}</div>);
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toContain("Use a | to separate them.");
  });
});

/**
 * NO_DASH_RULE in the chat prompt is advice Haiku ignores: four live replies
 * on 2026-09-06, with the rule in place, carried exactly three em dashes each
 * ("Stale initiative check-ins <em dash> Multiple initiatives..."). The
 * deterministic strip at render is the guarantee, and it is scoped to what
 * Pace wrote: a dash the user typed is the user's, not ours to rewrite.
 */
describe("formatAssistantContent - the dash backstop the prompt rule could not deliver", () => {
  it("turns a spoken em dash in Pace's reply into a comma", () => {
    const { container } = render(
      <div>{formatAssistantContent("Stale check-ins — nine initiatives lack updates.")}</div>,
    );
    expect(container.textContent).toContain("Stale check-ins, nine initiatives lack updates.");
    expect(container.textContent).not.toMatch(/[—–]/);
  });

  it("turns a numeric range dash into a hyphen", () => {
    const { container } = render(<div>{formatAssistantContent("Reach 5–10 design partners.")}</div>);
    expect(container.textContent).toContain("5-10");
    expect(container.textContent).not.toMatch(/[—–]/);
  });

  it("strips dashes inside table cells and headings too", () => {
    const md = ["## Risks — this week", "| KR | State |", "| --- | --- |", "| ARPU — flat | behind |"].join("\n");
    const { container } = render(<div>{formatAssistantContent(md)}</div>);
    expect(container.textContent).not.toMatch(/[—–]/);
    expect(container.querySelector("h4")?.textContent).toBe("Risks, this week");
    expect(container.querySelector("td")?.textContent).toBe("ARPU, flat");
  });

  it("leaves the user's own words alone (the plain path keeps the dash)", () => {
    const { container } = render(
      <div>{formatContentWithCitations("I meant the Q3 plan — not Q2.")}</div>,
    );
    expect(container.textContent).toContain("—");
  });

  it("renders bold on the kit, no inline colour on the strong", () => {
    // The old purple tokens.accent.violetLight inline style, left alone in #300.
    const { container } = render(<div>{formatContent("**Top risk:** churn")}</div>);
    const strong = container.querySelector("strong");
    expect(strong?.textContent).toBe("Top risk:");
    expect(strong?.hasAttribute("style")).toBe(false);
  });
});
