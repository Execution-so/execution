import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import posthog from "posthog-js";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

import {
  CitationChip,
  defaultToneFor,
  routeFor,
  type CitationEntityType,
} from "./CitationChip";

beforeEach(() => {
  (posthog.capture as ReturnType<typeof vi.fn>).mockClear();
});

function renderAt(path: string, ui: ReactNode) {
  const { hook, history } = memoryLocation({ path, record: true });
  return { ...render(<Router hook={hook}>{ui}</Router>), history };
}

describe("CitationChip", () => {
  it("renders the short label", () => {
    renderAt(
      "/dashboard",
      <CitationChip entityType="kr" entityId="kr_1" shortLabel="DAU Q2" />,
    );
    expect(screen.getByText("DAU Q2")).toBeInTheDocument();
  });

  it("sets an aria-label that includes the entity type and short label", () => {
    renderAt(
      "/dashboard",
      <CitationChip entityType="kr" entityId="kr_1" shortLabel="DAU Q2" />,
    );
    expect(screen.getByTestId("citation-chip")).toHaveAttribute(
      "aria-label",
      "KR · DAU Q2",
    );
  });

  it("renders an <a> with the canonical entity route by default", () => {
    renderAt(
      "/dashboard",
      <CitationChip entityType="initiative" entityId="init_42" shortLabel="API rollout" />,
    );
    const chip = screen.getByTestId("citation-chip");
    expect(chip.tagName).toBe("A");
    expect(chip).toHaveAttribute("href", "/initiatives/init_42");
  });

  it("renders a <button> when onClick is provided (no Link wrapper)", () => {
    const onClick = vi.fn();
    renderAt(
      "/dashboard",
      <CitationChip
        entityType="kr"
        entityId="kr_1"
        shortLabel="DAU Q2"
        onClick={onClick}
      />,
    );
    const chip = screen.getByTestId("citation-chip");
    expect(chip.tagName).toBe("BUTTON");
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("defaults amber tone for KR/objective", () => {
    renderAt(
      "/dashboard",
      <CitationChip entityType="kr" entityId="kr_1" shortLabel="X" />,
    );
    const chip = screen.getByTestId("citation-chip");
    // The kit .cite class carries the look; the tone rides on data-tone so
    // editorial.css picks the colour. No inline style anywhere on the chip.
    expect(chip).toHaveClass("cite");
    expect(chip).toHaveAttribute("data-tone", "amber");
    expect(chip.hasAttribute("style")).toBe(false);
    expect(chip.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("defaults red tone for driftFinding", () => {
    renderAt(
      "/dashboard",
      <CitationChip entityType="driftFinding" entityId="d_1" shortLabel="X" />,
    );
    const chip = screen.getByTestId("citation-chip");
    expect(chip).toHaveAttribute("data-tone", "red");
    expect(chip.hasAttribute("style")).toBe(false);
  });

  it("respects a `tone` override over the entityType default", () => {
    renderAt(
      "/dashboard",
      <CitationChip
        entityType="kr"
        entityId="kr_1"
        shortLabel="X"
        tone="green"
      />,
    );
    const chip = screen.getByTestId("citation-chip");
    expect(chip).toHaveAttribute("data-tone", "green");
    expect(chip.hasAttribute("style")).toBe(false);
  });

  it("forwards data-entity-* attributes for instrumentation", () => {
    renderAt(
      "/dashboard",
      <CitationChip entityType="plan" entityId="plan_7" shortLabel="2026 OKRs" />,
    );
    const chip = screen.getByTestId("citation-chip");
    expect(chip).toHaveAttribute("data-entity-type", "plan");
    expect(chip).toHaveAttribute("data-entity-id", "plan_7");
  });

  // Smoke test for routeFor — keeps the route map honest if the schema ever
  // adds a new entity type that the switch doesn't cover.
  it("routeFor returns a non-empty path for routable entity types", () => {
    const routableTypes: CitationEntityType[] = [
      "kr",
      "objective",
      "plan",
      "initiative",
      "checkin",
      "driftFinding",
      "team",
    ];
    for (const type of routableTypes) {
      expect(routeFor(type, "id_1")).toMatch(/^\/[^?]/);
    }
  });

  it("routeFor returns null for commit and external integration types", () => {
    const textOnlyTypes: CitationEntityType[] = [
      "commit",
      "jiraIssue",
      "linearIssue",
      "clickupTask",
      "slackChannel",
    ];
    for (const type of textOnlyTypes) {
      expect(routeFor(type, "id_1")).toBeNull();
    }
  });

  it("defaultToneFor returns mapped tones for known types", () => {
    expect(defaultToneFor("driftFinding")).toBe("red");
    expect(defaultToneFor("kr")).toBe("amber");
    expect(defaultToneFor("objective")).toBe("amber");
    expect(defaultToneFor("initiative")).toBe("violet");
    expect(defaultToneFor("plan")).toBe("neutral");
    expect(defaultToneFor("team")).toBe("neutral");
  });

  it("emits dashboard_citation_click on link click with entityType/id/surface/workspaceId", () => {
    renderAt(
      "/dashboard",
      <CitationChip
        entityType="kr"
        entityId="kr_42"
        shortLabel="DAU Q2"
        surface="momentum"
        workspaceId="ws_1"
      />,
    );
    fireEvent.click(screen.getByTestId("citation-chip"));
    expect(posthog.capture).toHaveBeenCalledWith("dashboard_citation_click", {
      entityType: "kr",
      entityId: "kr_42",
      surface: "momentum",
      workspaceId: "ws_1",
    });
  });

  it("emits dashboard_citation_click on button click and still invokes onClick", () => {
    const onClick = vi.fn();
    renderAt(
      "/dashboard",
      <CitationChip
        entityType="initiative"
        entityId="init_7"
        shortLabel="API"
        surface="team"
        workspaceId="ws_2"
        onClick={onClick}
      />,
    );
    fireEvent.click(screen.getByTestId("citation-chip"));
    expect(onClick).toHaveBeenCalledOnce();
    expect(posthog.capture).toHaveBeenCalledWith("dashboard_citation_click", {
      entityType: "initiative",
      entityId: "init_7",
      surface: "team",
      workspaceId: "ws_2",
    });
  });
});

describe("CitationChip — external types (codex F9)", () => {
  it("jiraIssue with externalUrl renders as external <a> target=_blank", () => {
    renderAt(
      "/",
      <CitationChip entityType="jiraIssue" entityId="GV-42" shortLabel="GV-42" externalUrl="https://j/GV-42" />,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://j/GV-42");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("slackChannel with externalUrl renders correctly", () => {
    renderAt("/",
      <CitationChip entityType="slackChannel" entityId="C01" shortLabel="#eng" externalUrl="https://s/C01" />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://s/C01");
  });

  it("external type WITHOUT externalUrl: text-only span, no link", () => {
    renderAt("/",
      <CitationChip entityType="jiraIssue" entityId="GV-42" shortLabel="GV-42" externalUrl={null} />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("GV-42")).toBeInTheDocument();
  });

  it("commit (audit_logs) entity: text-only", () => {
    renderAt("/",
      <CitationChip entityType="commit" entityId="abc123" shortLabel="abc123" />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("existing kr type still routes via wouter Link (regression)", () => {
    renderAt("/",
      <CitationChip entityType="kr" entityId="kr_1" shortLabel="DAU Q2" />,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/plans?kr=kr_1");
    expect(link).not.toHaveAttribute("target");
  });
});

describe("CitationChip — planId/krId deep-link hints (cross-cutting fix 2026-05-23)", () => {
  it("KR with planId routes to /plans/<planId>?kr=<id>", () => {
    renderAt("/",
      <CitationChip
        entityType="kr"
        entityId="kr-1"
        shortLabel="DAU"
        planId="plan-A"
      />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/plans/plan-A?kr=kr-1");
  });

  it("KR without planId falls back to /plans?kr=<id> (legacy)", () => {
    renderAt("/",
      <CitationChip entityType="kr" entityId="kr-1" shortLabel="DAU" />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/plans?kr=kr-1");
  });

  it("checkin with planId + krId routes to /plans/<planId>?kr=<krId>#checkin-<id>", () => {
    renderAt("/",
      <CitationChip
        entityType="checkin"
        entityId="chk-1"
        shortLabel="+5%"
        planId="plan-A"
        krId="kr-1"
      />,
    );
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/plans/plan-A?kr=kr-1#checkin-chk-1",
    );
  });

  it("checkin without planId+krId falls back to /initiatives?checkin=<id>", () => {
    renderAt("/",
      <CitationChip entityType="checkin" entityId="chk-1" shortLabel="+5%" />,
    );
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/initiatives?checkin=chk-1",
    );
  });

  it("checkin with planId but missing krId falls back to legacy path", () => {
    renderAt("/",
      <CitationChip
        entityType="checkin"
        entityId="chk-1"
        shortLabel="+5%"
        planId="plan-A"
      />,
    );
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/initiatives?checkin=chk-1",
    );
  });

  it("initiative ignores stray planId — never routes into /plans/", () => {
    renderAt("/",
      <CitationChip
        entityType="initiative"
        entityId="init-1"
        shortLabel="Onboarding"
        planId="plan-A"
      />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/initiatives/init-1");
  });

  it("objective ignores planId hint (out of scope for this fix)", () => {
    renderAt("/",
      <CitationChip
        entityType="objective"
        entityId="obj-1"
        shortLabel="Grow DAU"
        planId="plan-A"
      />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/plans?objective=obj-1");
  });
});
