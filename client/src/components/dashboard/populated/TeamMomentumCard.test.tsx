import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { TeamMomentumCard, type TeamMomentumTeam } from "./TeamMomentumCard";

const FIXTURE: TeamMomentumTeam[] = [
  {
    name: "Engineering",
    color: "#8B5CF6",
    score: 78,
    trend: "+12",
    sub: "4 KRs · 9 commits",
    spark: [6, 7, 5, 8, 9, 7, 9, 11],
  },
  {
    name: "Product",
    color: null,
    score: 64,
    trend: "+4",
    sub: "3 KRs · 2 docs",
    spark: [4, 5, 4, 5, 6, 5, 6, 6],
  },
  {
    name: "GTM",
    color: "#06B6D4",
    score: 52,
    trend: "-3",
    sub: "2 KRs · 1 at risk",
    spark: [7, 6, 5, 6, 4, 4, 3, 3],
  },
];

describe("TeamMomentumCard", () => {
  it("renders a row per team", () => {
    renderWithProviders(<TeamMomentumCard teams={FIXTURE} />);
    expect(screen.getAllByTestId("team-momentum-row")).toHaveLength(3);
  });

  it("renders team names, scores, and trends", () => {
    renderWithProviders(<TeamMomentumCard teams={FIXTURE} />);
    expect(screen.getByText("Engineering")).toBeInTheDocument();
    expect(screen.getByText("GTM")).toBeInTheDocument();
    const scores = screen.getAllByTestId("team-momentum-score");
    expect(scores.map((n) => n.textContent)).toEqual(["78", "64", "52"]);
    const trends = screen.getAllByTestId("team-momentum-trend");
    expect(trends.map((n) => n.textContent)).toEqual(["+12", "+4", "-3"]);
  });

  it("draws one sparkline per team", () => {
    renderWithProviders(<TeamMomentumCard teams={FIXTURE} />);
    expect(screen.getAllByTestId("team-momentum-spark")).toHaveLength(3);
  });

  it("wears the editorial kit: .card frame, rulehead h2 with the range caption, .row rows, the team colour dot is the only inline style, trend in steady or drift ink", () => {
    const { container } = renderWithProviders(<TeamMomentumCard teams={FIXTURE} />);
    const root = screen.getByTestId("team-momentum-card");
    expect(root.classList.contains("card")).toBe(true);
    const h2 = screen.getByRole("heading", { level: 2, name: "Team momentum" });
    expect(h2.parentElement?.classList.contains("rulehead")).toBe(true);
    expect(h2.parentElement?.querySelector(".caption")?.textContent).toBe("last 7d");
    const rows = screen.getAllByTestId("team-momentum-row");
    for (const r of rows) expect(r.classList.contains("row")).toBe(true);
    // The only inline style allowed is the user-picked team colour on the
    // dot (a CSS variable cannot stand in for user data); a team with no
    // colour gets the accent dot with no style at all.
    const styled = Array.from(container.querySelectorAll("[style]"));
    expect(styled).toHaveLength(2);
    for (const el of styled) expect(el.classList.contains("dot")).toBe(true);
    const dots = screen.getAllByTestId("team-momentum-dot");
    expect(dots).toHaveLength(3);
    expect(dots[1].className).toContain("bg-(--ed-accent)");
    const trends = screen.getAllByTestId("team-momentum-trend");
    expect(trends[0].className).toContain("text-(--steady)");
    expect(trends[2].className).toContain("text-(--drift)");
    const sparks = screen.getAllByTestId("team-momentum-spark");
    expect(sparks[0].getAttribute("class")).toContain("stroke-(--steady)");
    expect(sparks[2].getAttribute("class")).toContain("stroke-(--drift)");
  });

  it("adds no .card class when frame is none (Momentum owns the frame)", () => {
    renderWithProviders(<TeamMomentumCard teams={FIXTURE} frame="none" />);
    expect(screen.getByTestId("team-momentum-card").classList.contains("card")).toBe(false);
  });

  it("renders the empty state in Pace voice with a kit button CTA", () => {
    const { container } = renderWithProviders(<TeamMomentumCard teams={[]} />);
    expect(screen.getByTestId("team-momentum-empty")).toBeInTheDocument();
    expect(screen.getByText(/Teams you create show their weekly momentum here/)).toBeInTheDocument();
    const link = screen.getByTestId("team-momentum-empty-link");
    expect(link).toHaveAttribute("href", "/dashboard/team");
    expect(link).toHaveClass("btn", "btn-line", "btn-sm");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("does not render the empty state when there's data", () => {
    renderWithProviders(<TeamMomentumCard teams={FIXTURE} />);
    expect(screen.queryByTestId("team-momentum-empty")).toBeNull();
  });

  it("draws no sparkline for a 1-point series (Momentum passes a single value)", () => {
    renderWithProviders(<TeamMomentumCard teams={[{ ...FIXTURE[0], spark: [5] }]} />);
    expect(screen.queryByTestId("team-momentum-spark")).toBeNull();
    expect(screen.getByTestId("team-momentum-row")).toBeInTheDocument();
  });
});
