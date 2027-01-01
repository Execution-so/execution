import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { SharedReport as Report } from "@shared/shared-report";

import { server } from "@/test/msw-server";
import { renderWithProviders } from "@/test/test-utils";
import { commitMappingsCopy } from "@/lib/copy/commitMappings";
import SharedReport from "./SharedReport";

/**
 * Contract: the page reads the token from after the "#", sends it in a request
 * body and nowhere else, and shows the frozen report with no sign in. A link
 * that opens nothing says so without saying why.
 */

const copy = commitMappingsCopy.sharedReport;
const TOKEN = "tok_Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZg";

// Midday, so the day reads the same on any clock a test machine keeps.
const REPORT: Report = {
  workspaceName: "Northwind",
  sharedBy: "Dana Engineer",
  createdAt: "2026-11-11T12:00:00.000Z",
  expiresAt: "2026-12-11T12:00:00.000Z",
  windowDays: 30,
  total: 3,
  keyResults: [
    {
      title: "Cut checkout errors to 1%",
      planName: "Q4 plan",
      status: "at_risk",
      pullRequests: [
        { repo: "northwind/shop", number: 41, title: "Retry failed card payments", state: "merged" },
        { repo: "northwind/shop", number: 44, title: "Show the decline reason", state: "open" },
      ],
    },
    { title: "Ship the mobile beta", planName: "Growth plan", status: "on_track", pullRequests: [] },
  ],
  unlinked: [{ repo: "northwind/api", number: 7, title: "Bump the linter", state: "merged" }],
};

interface Seen {
  url: string;
  body: unknown;
  authorization: string | null;
}
let seen: Seen[];

function serve(answer: () => Response) {
  server.use(
    http.post("*/api/shared-reports/read", async ({ request }) => {
      seen.push({
        url: request.url,
        body: await request.json(),
        authorization: request.headers.get("authorization"),
      });
      return answer();
    }),
  );
}
const opens = (report: Report) => () => HttpResponse.json({ success: true, data: report });

beforeEach(() => {
  seen = [];
  window.location.hash = `#${TOKEN}`;
});
afterEach(() => {
  window.location.hash = "";
  localStorage.clear();
});

describe("SharedReport", () => {
  // fails_when=the token reaches a server log, or a signed in reader's session rides along
  it("sends the token in the request body and nowhere else, with no sign in", async () => {
    localStorage.setItem("accessToken", "a-signed-in-readers-token");
    serve(opens(REPORT));
    renderWithProviders(<SharedReport />);
    await screen.findByTestId("shared-report-summary");

    expect(seen).toHaveLength(1);
    expect(seen[0].body).toEqual({ token: TOKEN });
    expect(seen[0].url).not.toContain(TOKEN);
    expect(new URL(seen[0].url).search).toBe("");
    expect(seen[0].authorization).toBeNull();
  });

  it("shows the report: who shared it and when, each Key Result with its pull requests, and the rest", async () => {
    serve(opens(REPORT));
    renderWithProviders(<SharedReport />);

    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(copy.title("Northwind"));
    expect(screen.getByText(/Shared by Dana Engineer on .*November.*2026\. A snapshot of the 30 days/)).toBeInTheDocument();
    expect(screen.getByTestId("shared-report-summary")).toHaveTextContent(
      "2 of 3 pull requests sit under a Key Result. 1 under none. 1 Key Result has no pull request in this period.",
    );

    const sections = screen.getAllByTestId("shared-report-key-result");
    expect(sections).toHaveLength(2);
    expect(sections[0]).toHaveTextContent("Cut checkout errors to 1%");
    expect(sections[0]).toHaveTextContent("Q4 plan · 2");
    expect(within(sections[0]).getByText(copy.status.at_risk)).toHaveClass("stamp-caution");
    const rows = within(sections[0]).getAllByTestId("shared-report-pull-request");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Retry failed card payments");
    expect(rows[0]).toHaveTextContent("northwind/shop #41");
    expect(within(rows[0]).getByText(copy.state.merged)).toHaveClass("stamp-steady");
    expect(within(rows[1]).getByText(copy.state.open)).toHaveClass("stamp-quiet");

    // A Key Result nothing sits under still shows, saying so.
    expect(sections[1]).toHaveTextContent("Ship the mobile beta");
    expect(within(sections[1]).getByText(copy.status.on_track)).toHaveClass("stamp-steady");
    expect(sections[1]).toHaveTextContent(copy.noPullRequests);
    expect(within(sections[1]).queryByTestId("shared-report-pull-request")).toBeNull();

    const unlinked = screen.getByTestId("shared-report-unlinked");
    expect(unlinked).toHaveTextContent(copy.none);
    expect(unlinked).toHaveTextContent("Bump the linter");
    expect(unlinked).toHaveTextContent("northwind/api #7");

    expect(screen.getByText(/This link stops working on .*December.*2026\./)).toBeInTheDocument();
  });

  // fails_when=the page sends a reader outside the workspace to a repository they cannot open
  it("links nowhere but the product's own site", async () => {
    serve(opens(REPORT));
    const { container } = renderWithProviders(<SharedReport />);
    await screen.findByTestId("shared-report-summary");
    const outside = Array.from(container.querySelectorAll("a"))
      .map((a) => a.getAttribute("href") ?? "")
      .filter((href) => /^https?:/.test(href));
    expect(outside.length).toBeGreaterThan(0);
    for (const href of outside) expect(href).not.toMatch(/github/i);
  });

  it("says when only the newest pull requests are listed", async () => {
    serve(opens({ ...REPORT, total: 812 }));
    renderWithProviders(<SharedReport />);
    expect(await screen.findByTestId("shared-report-summary")).toHaveTextContent(copy.newest(3, 812));
  });

  it("reads plainly when the period holds no pull request", async () => {
    serve(
      opens({
        ...REPORT,
        total: 0,
        keyResults: [{ ...REPORT.keyResults[1] }],
        unlinked: [],
      }),
    );
    renderWithProviders(<SharedReport />);
    const summary = await screen.findByTestId("shared-report-summary");
    // Not the "quiet" line too: with nothing listed it would say the same thing twice.
    expect(summary.textContent).toBe(copy.summary(0, 0));
    expect(screen.queryByTestId("shared-report-unlinked")).toBeNull();
  });

  it("falls back to a plain stamp for a status it does not know", async () => {
    serve(opens({ ...REPORT, keyResults: [{ ...REPORT.keyResults[0], status: "paused" }] }));
    renderWithProviders(<SharedReport />);
    const section = await screen.findByTestId("shared-report-key-result");
    expect(within(section).getByText(copy.status.not_started)).toHaveClass("stamp-quiet");
  });

  // fails_when=a dead link shows an error that tells a guesser the link once existed
  it("says the link opens nothing when the server knows no such link", async () => {
    serve(() => HttpResponse.json({ success: false, error: "This link does not open a report" }, { status: 404 }));
    renderWithProviders(<SharedReport />);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(copy.gone.title);
    expect(screen.getByText(copy.gone.text)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("shared-report-summary")).toBeNull();
  });

  it("asks the server nothing when the address carries no token", async () => {
    window.location.hash = "";
    serve(opens(REPORT));
    renderWithProviders(<SharedReport />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(copy.gone.title);
    // Long enough for a request to have left, had one been made.
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toHaveLength(0);
  });

  it("says the report could not be loaded when the server fails, not that the link is dead", async () => {
    serve(() => HttpResponse.json({ success: false }, { status: 500 }));
    renderWithProviders(<SharedReport />);
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.failed);
    expect(screen.queryByText(copy.gone.title)).toBeNull();
  });

  it("asks search engines to stay out for as long as it is on screen", async () => {
    serve(opens(REPORT));
    const robots = () => document.head.querySelector('meta[name="robots"]');
    const { unmount } = renderWithProviders(<SharedReport />);
    await waitFor(() => expect(robots()).not.toBeNull());
    expect(robots()).toHaveAttribute("content", "noindex, nofollow");
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute("content")).toMatch(/^Shared report \|/);
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toMatch(/\/shared-report$/);
    unmount();
    expect(robots()).toBeNull();
  });
});
