import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { commonCopy } from "@/lib/copy";
import { PaceStreamError } from "./PaceStreamError";

describe("PaceStreamError", () => {
  // fails_when=a server with no AI key tells the user to retry, which cannot work
  it("names the missing AI key and offers no retry", () => {
    renderWithProviders(
      <PaceStreamError error={{ message: "No AI key is configured", stage: "not_configured" }} onRetry={vi.fn()} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(commonCopy.pace.notConfigured);
    expect(screen.queryByText("No AI key is configured")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("offers Upgrade, not Retry, when the budget ran out", () => {
    renderWithProviders(
      <PaceStreamError error={{ message: "AI token limit reached", stage: "budget" }} onRetry={vi.fn()} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("AI token limit reached");
    expect(screen.getByRole("link", { name: "Upgrade" })).toHaveAttribute("href", "/settings?section=billing");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the message and retries any other failure, when the caller can retry", () => {
    const onRetry = vi.fn();
    const { unmount } = renderWithProviders(
      <PaceStreamError error={{ message: "Pace lost the connection", stage: "send" }} onRetry={onRetry} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Pace lost the connection");
    fireEvent.click(screen.getByRole("button", { name: commonCopy.buttons.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    unmount();

    renderWithProviders(<PaceStreamError error={{ message: "Pace lost the connection", stage: "send" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Pace lost the connection");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
