import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderWithProviders, screen, fireEvent, waitFor } from "@/test/test-utils";
import { RecentCheckinsCard, type RecentCheckinRow } from "./RecentCheckinsCard";

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => toastError(...args),
    success: vi.fn(),
  },
}));

const FIXTURE: RecentCheckinRow[] = [
  {
    id: "c1",
    krTitle: "AI assistant beta launches with ≥ 50 design partners",
    teamName: "Eng",
    ownerName: "Devon R.",
    newValue: 32,
    target: 50,
    status: "on_track",
    when: "12m ago",
  },
  {
    id: "c2",
    krTitle: "New ARR from existing accounts",
    teamName: "GTM",
    ownerName: "Mira K.",
    newValue: "$428k",
    target: "$600k",
    status: "at_risk",
    when: "2h ago",
  },
];

describe("RecentCheckinsCard", () => {
  beforeEach(() => {
    toastError.mockReset();

    // jsdom doesn't provide URL.createObjectURL / revokeObjectURL,
    // shim them so the CSV download handler can complete.
    (global as unknown as { URL: typeof URL }).URL.createObjectURL = vi
      .fn()
      .mockReturnValue("blob:mock-url");
    (global as unknown as { URL: typeof URL }).URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // Tidy up any pending fetch mock the test may have set
    if ("fetch" in global) {
      // we set it via vi.spyOn; vi.restoreAllMocks reverts that
    }
  });

  it("renders the card title", () => {
    renderWithProviders(
      <RecentCheckinsCard workspaceId="ws-1" checkins={FIXTURE} />,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Recent KR check-ins" })).toBeInTheDocument();
  });

  it("renders the header row and one row per check-in", () => {
    renderWithProviders(
      <RecentCheckinsCard workspaceId="ws-1" checkins={FIXTURE} />,
    );
    expect(screen.getByTestId("recent-checkins-header-row")).toBeInTheDocument();
    expect(screen.getAllByTestId("recent-checkin-row")).toHaveLength(2);
    expect(
      screen.getByText("AI assistant beta launches with ≥ 50 design partners"),
    ).toBeInTheDocument();
    expect(screen.getByText("Devon R.")).toBeInTheDocument();
  });

  it("renders status chips with mapped labels", () => {
    renderWithProviders(
      <RecentCheckinsCard workspaceId="ws-1" checkins={FIXTURE} />,
    );
    const statuses = screen.getAllByTestId("recent-checkin-status");
    expect(statuses[0]).toHaveTextContent("ON TRACK");
    expect(statuses[1]).toHaveTextContent("AT RISK");
  });

  it("renders empty state when checkins is empty", () => {
    renderWithProviders(<RecentCheckinsCard workspaceId="ws-1" checkins={[]} />);
    expect(screen.getByTestId("recent-checkins-empty")).toBeInTheDocument();
    expect(
      screen.getByText(/No check-ins this week\. Update a KR to start tracking momentum\./),
    ).toBeInTheDocument();
  });

  it("renders the Update KR CTA when onUpdateKr is provided and list is empty", () => {
    const onUpdateKr = vi.fn();
    renderWithProviders(
      <RecentCheckinsCard
        workspaceId="ws-1"
        checkins={[]}
        onUpdateKr={onUpdateKr}
      />,
    );
    fireEvent.click(screen.getByTestId("recent-checkins-update-kr"));
    expect(onUpdateKr).toHaveBeenCalledTimes(1);
  });

  it("CSV export button triggers a fetch to the workspace CSV endpoint", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(
        new Response("kr,owner\nFoo,Bar\n", { status: 200 }),
      );

    renderWithProviders(
      <RecentCheckinsCard workspaceId="ws-42" checkins={FIXTURE} />,
    );
    fireEvent.click(screen.getByTestId("recent-checkins-export-csv"));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/workspaces/ws-42/dashboard/kr-checkins.csv",
        expect.objectContaining({ credentials: "include" }),
      );
    });

    // URL.createObjectURL was called with the blob
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it("CSV export error path shows a Sonner error toast on non-OK response", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response("not found", { status: 404 }),
    );

    renderWithProviders(
      <RecentCheckinsCard workspaceId="ws-1" checkins={FIXTURE} />,
    );
    fireEvent.click(screen.getByTestId("recent-checkins-export-csv"));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        expect.stringMatching(/Couldn't download CSV/i),
      );
    });
  });

  it("CSV export error path shows a Sonner error toast on network rejection", async () => {
    vi.spyOn(global, "fetch").mockRejectedValue(new Error("network down"));

    renderWithProviders(
      <RecentCheckinsCard workspaceId="ws-1" checkins={FIXTURE} />,
    );
    fireEvent.click(screen.getByTestId("recent-checkins-export-csv"));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        expect.stringMatching(/Couldn't download CSV/i),
      );
    });
  });

  it("hides Export CSV when checkins is empty (nothing to export)", () => {
    renderWithProviders(<RecentCheckinsCard workspaceId="ws-1" checkins={[]} />);
    expect(screen.queryByTestId("recent-checkins-export-csv")).toBeNull();
  });

  it("wears the editorial kit with no inline style; frame maps to .card or nothing", () => {
    const { unmount } = renderWithProviders(
      <RecentCheckinsCard workspaceId="ws-1" checkins={FIXTURE} />,
    );
    const root = screen.getByTestId("recent-checkins-card");
    expect(root).toHaveClass("card");
    // DESIGN.md 0.6: no inline style except a truly dynamic, non-colour value. This card has none.
    expect(root.querySelectorAll("[style]")).toHaveLength(0);
    expect(
      screen.getByRole("heading", { level: 2, name: "Recent KR check-ins" }).parentElement,
    ).toHaveClass("rulehead");
    expect(screen.getByTestId("recent-checkins-export-csv")).toHaveClass("btn", "btn-line", "btn-sm");
    // the table scrolls sideways inside the card below its column width (DESIGN.md overflow wrappers)
    expect(root.querySelector(".tbl")).not.toBeNull();
    expect(screen.getByTestId("recent-checkins-header-row")).toHaveClass("th");
    const rows = screen.getAllByTestId("recent-checkin-row");
    expect(rows[0]).toHaveClass("row");
    const statuses = screen.getAllByTestId("recent-checkin-status");
    expect(statuses[0]).toHaveClass("stamp", "stamp-steady");
    expect(statuses[1]).toHaveClass("stamp", "stamp-caution");
    unmount();
    // frame="none" (what Momentum passes) adds no box: Momentum's own test asserts zero .card in main.
    renderWithProviders(<RecentCheckinsCard workspaceId="ws-1" checkins={FIXTURE} frame="none" />);
    expect(screen.getByTestId("recent-checkins-card")).not.toHaveClass("card");
  });

  it("maps every KR status to a kit stamp and renders no dash for a missing team", () => {
    const rows: RecentCheckinRow[] = (
      ["behind", "overdue", "achieved", "not_started", "weird"] as const
    ).map((status, i) => ({
      id: `s${i}`,
      krTitle: `KR ${i}`,
      ownerName: "Ada",
      newValue: 1,
      target: 2,
      status,
      when: "1d ago",
    }));
    renderWithProviders(<RecentCheckinsCard workspaceId="ws-1" checkins={rows} />);
    const statuses = screen.getAllByTestId("recent-checkin-status");
    expect(statuses[0]).toHaveClass("stamp-drift");
    expect(statuses[1]).toHaveClass("stamp-drift");
    expect(statuses[2]).toHaveClass("stamp-steady");
    expect(statuses[3]).toHaveClass("stamp-quiet");
    expect(statuses[4]).toHaveClass("stamp-quiet");
    expect(statuses[4]).toHaveTextContent("WEIRD");
    expect(screen.queryByText("\u2014")).toBeNull();
  });

  it("gives the KR title column a real floor and two lines instead of one truncated line", () => {
    // Measured 2026-09-07 on Momentum: the 1fr title column got 68px at 393
    // and 127px at 1360 next to five fixed columns, so every title truncated.
    renderWithProviders(<RecentCheckinsCard workspaceId="ws1" checkins={FIXTURE} />);
    const title = screen.getByText("New ARR from existing accounts");
    expect(title).toHaveClass("line-clamp-2");
    expect(title).not.toHaveClass("truncate");
    const row = title.closest('[data-testid="recent-checkin-row"]') as HTMLElement;
    expect(row.className).toMatch(/minmax\(220px,1fr\)/);
    expect(row.parentElement).toHaveClass("min-w-[760px]");
  });
});
