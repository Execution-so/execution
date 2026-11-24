import { describe, it, expect, vi } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import { PaceSays } from "./PaceSays";

describe("PaceSays", () => {
  it("renders body copy with the locked 'PACE SAYS' header", () => {
    render(<PaceSays>Two of your KRs haven't been checked in for 11 days.</PaceSays>);
    expect(screen.getByTestId("pace-says-header").textContent).toBe("PACE SAYS");
    expect(screen.getByTestId("pace-says").textContent).toContain("11 days");
  });

  it("accepts a custom label override", () => {
    render(<PaceSays label="PACE NOTICED">Body</PaceSays>);
    expect(screen.getByTestId("pace-says-header").textContent).toBe("PACE NOTICED");
  });

  it("does not render a dismiss button by default", () => {
    render(<PaceSays>Body</PaceSays>);
    expect(screen.queryByTestId("pace-says-dismiss")).toBeNull();
  });

  it("renders dismiss button when dismissible=true", () => {
    render(<PaceSays dismissible>Body</PaceSays>);
    expect(screen.getByTestId("pace-says-dismiss")).toBeInTheDocument();
  });

  it("hides itself when dismissed", () => {
    render(<PaceSays dismissible>Body</PaceSays>);
    expect(screen.getByTestId("pace-says")).toBeInTheDocument();
    act(() => {
      screen.getByTestId("pace-says-dismiss").click();
    });
    expect(screen.queryByTestId("pace-says")).toBeNull();
  });

  it("wraps body in an anchor when anchor prop is provided", () => {
    render(<PaceSays anchor="/plans/abc">View plan</PaceSays>);
    const anchor = screen.getByTestId("pace-says-anchor");
    expect(anchor.tagName).toBe("A");
    expect(anchor).toHaveAttribute("href", "/plans/abc");
  });

  it("opens external anchors in a new tab with rel='noopener noreferrer'", () => {
    render(<PaceSays anchor="https://github.com/example">External</PaceSays>);
    const anchor = screen.getByTestId("pace-says-anchor");
    expect(anchor).toHaveAttribute("target", "_blank");
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("internal anchors do NOT get target='_blank'", () => {
    render(<PaceSays anchor="/plans/abc">Internal</PaceSays>);
    const anchor = screen.getByTestId("pace-says-anchor");
    expect(anchor).not.toHaveAttribute("target");
  });

  it("fires onDismiss callback then unmounts when dismissible + onDismiss are both set", () => {
    const onDismiss = vi.fn();
    const { container } = render(<PaceSays dismissible onDismiss={onDismiss}>body</PaceSays>);
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-testid='pace-says']")).not.toBeInTheDocument();
  });
});
