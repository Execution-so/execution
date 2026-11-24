/**
 * T13 — PaceChatMessages citation chip rendering.
 *
 * Verifies:
 * 1. Inline [N] tokens are replaced with CitationChip elements.
 * 2. Verdict chip renders in the message footer when verdict is present.
 * 3. Mixed internal + external citations both render citation chips.
 */
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { formatContentWithCitations } from "./PaceChatMessages";
import type { StreamCitation } from "@/hooks/use-pace-workflow-stream";

// Mock posthog (CitationChip captures events)
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

function renderAt(path: string, ui: ReactNode) {
  const { hook } = memoryLocation({ path, record: true });
  return render(<Router hook={hook}>{ui}</Router>);
}

describe("formatContentWithCitations — inline chip rendering", () => {
  it("replaces [N] tokens with citation chips keyed by ref number", () => {
    const citations: StreamCitation[] = [
      { ref: 1, row_id: "kr-abc123", source: "key_results", external_url: null },
      { ref: 2, row_id: "init-xyz789", source: "initiatives", external_url: null },
    ];

    const { container } = renderAt(
      "/plans",
      <div>{formatContentWithCitations("KR [1] drives initiative [2].", citations)}</div>,
    );

    // Both citation chips should be present
    const chips = container.querySelectorAll('[data-testid="citation-chip"]');
    expect(chips).toHaveLength(2);

    // Chip entity types should match the source mapping
    expect(chips[0].getAttribute("data-entity-type")).toBe("kr");
    expect(chips[1].getAttribute("data-entity-type")).toBe("initiative");
  });

  it("falls back to plain formatContent when no citations provided", () => {
    const { container } = renderAt(
      "/plans",
      <div>{formatContentWithCitations("No citations here **bold text**.")}</div>,
    );

    // No chip elements, bold text rendered
    const chips = container.querySelectorAll('[data-testid="citation-chip"]');
    expect(chips).toHaveLength(0);

    const text = container.textContent ?? "";
    expect(text).toContain("No citations here");
    expect(text).toContain("bold text");
  });

  it("renders external integration citations with the external url", () => {
    const citations: StreamCitation[] = [
      {
        ref: 3,
        row_id: "PROJ-123",
        source: "jira_issue",
        external_url: "https://example.atlassian.net/browse/PROJ-123",
      },
    ];

    const { container } = renderAt(
      "/plans",
      <div>{formatContentWithCitations("See Jira ticket [3] for details.", citations)}</div>,
    );

    const chips = container.querySelectorAll('[data-testid="citation-chip"]');
    expect(chips).toHaveLength(1);
    expect(chips[0].getAttribute("data-entity-type")).toBe("jiraIssue");
    // External citations render as <a> tags pointing to the external url
    const anchor = chips[0] as HTMLAnchorElement;
    expect(anchor.tagName).toBe("A");
    expect(anchor.href).toContain("PROJ-123");
  });
});

describe("PaceChatMessages — VerifierVerdictChip footer rendering", () => {
  // Import the VerifierVerdictChip directly to test verdict rendering in
  // isolation, since mounting the full PaceChatMessages requires heavy
  // auth/API mocking.

  it("VerifierVerdictChip shows grounded pill for grounded=true verdict", async () => {
    const { VerifierVerdictChip } = await import(
      "@/components/pace/VerifierVerdictChip"
    );

    const { container } = render(
      <VerifierVerdictChip grounded={true} issues={[]} confidence={0.92} />,
    );

    expect(container.textContent).toContain("Grounded");
    expect(container.querySelector("[title]")?.getAttribute("title")).toContain(
      "92%",
    );
  });

  it("VerifierVerdictChip shows issue count for grounded=false verdict", async () => {
    const { VerifierVerdictChip } = await import(
      "@/components/pace/VerifierVerdictChip"
    );

    const { container } = render(
      <VerifierVerdictChip
        grounded={false}
        issues={[
          { type: "ungrounded_claim", claim: "Revenue grew 20%", reason: "No evidence in context" },
          { type: "missing_evidence", claim: "Retention improved", reason: "No checkin data" },
        ]}
        confidence={0.45}
      />,
    );

    // Shows issue count
    expect(container.textContent).toContain("2");
    expect(container.textContent).toContain("issues");
  });
});
