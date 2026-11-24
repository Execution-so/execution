import { describe, it, expect } from "vitest";
import { renderWithProviders, screen } from "@/test/test-utils";
import { Bubble } from "./Bubble";

describe("Bubble", () => {
  it("renders Pace text with a timestamp", () => {
    renderWithProviders(<Bubble who="pace" t="Hi there" time="2 min ago" />);
    expect(screen.getByText("Hi there")).toBeInTheDocument();
    expect(screen.getByText("2 min ago")).toBeInTheDocument();
  });

  it("renders user text without timestamp slot", () => {
    renderWithProviders(<Bubble who="user" t="Got it" />);
    expect(screen.getByText("Got it")).toBeInTheDocument();
  });

  it("renders quick-reply chips ONLY for Pace bubbles", () => {
    renderWithProviders(
      <Bubble
        who="pace"
        t="Q1"
        chips={[{ label: "B2B SaaS" }, { label: "Marketplace" }]}
      />,
    );
    expect(screen.getByText("B2B SaaS")).toBeInTheDocument();
    expect(screen.getByText("Marketplace")).toBeInTheDocument();
  });

  it("ignores chips on user bubbles", () => {
    renderWithProviders(
      <Bubble who="user" t="Reply" chips={[{ label: "Should not render" }]} />,
    );
    expect(screen.queryByText("Should not render")).toBeNull();
  });

  it("keeps the blank line Pace writes between the acknowledgment and the question", () => {
    // The server joins the two tool fields as "ack\n\nquestion"; a bare
    // string in a normal-whitespace bubble runs them into one paragraph.
    renderWithProviders(<Bubble who="pace" t={"Love it, a lean team.\n\nWhat stage is the company at?"} />);
    expect(screen.getByText("Love it, a lean team.")).toBeInTheDocument();
    expect(screen.getByText("What stage is the company at?")).toBeInTheDocument();
  });

  it("strips the em dash Pace still writes despite the prompt rule", () => {
    // Live reply saved 2026-09-06: "Love those goals — clear, measurable"
    const { container } = renderWithProviders(
      <Bubble who="pace" t="Love those goals — clear, measurable targets." />,
    );
    expect(container.textContent).not.toMatch(/[–—]/);
    expect(screen.getByText("Love those goals, clear, measurable targets.")).toBeInTheDocument();
  });

  it("leaves a dash the user typed alone", () => {
    renderWithProviders(<Bubble who="user" t="Growth — maybe Scale-up" />);
    expect(screen.getByText("Growth — maybe Scale-up")).toBeInTheDocument();
  });

  it("keeps the new lines the user typed with shift+enter", () => {
    const { container } = renderWithProviders(<Bubble who="user" t={"Line one\nLine two"} />);
    expect(container.querySelector(".bub-me")).toHaveClass("whitespace-pre-wrap");
  });

  it("renders the typing state as three pulsing, screen-reader-hidden dots with an accessible label, never a static ellipsis", () => {
    const { container } = renderWithProviders(<Bubble who="pace" t="" typing />);
    const status = screen.getByRole("status", { name: /pace is thinking/i });
    const dots = container.querySelectorAll(".pace-thinking-dot");
    expect(dots).toHaveLength(3);
    dots.forEach((dot) => expect(dot).toHaveAttribute("aria-hidden", "true"));
    expect(status.textContent).not.toContain("...");
  });
});
