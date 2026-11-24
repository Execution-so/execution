import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { ErrorBoundary } from "./ErrorBoundary";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

vi.mock("@sentry/react", () => ({
  captureException: vi.fn(),
}));

function Boom(): never {
  throw new Error("test boom");
}

function ChunkBoom(): never {
  // Safari/iOS phrasing for a failed dynamic module import after a deploy.
  throw new TypeError("Importing a module script failed.");
}

function ChromeChunkBoom(): never {
  throw new TypeError("Failed to fetch dynamically imported module: /assets/x.js");
}

describe("ErrorBoundary", () => {
  let errSpy: ReturnType<typeof vi.spyOn>;
  let reloadSpy: ReturnType<typeof vi.fn>;
  const originalLocation = window.location;

  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    sessionStorage.clear();
    reloadSpy = vi.fn();
    // window.location.reload is non-configurable in jsdom — swap the whole
    // location object instead, then restore in afterEach.
    Object.defineProperty(window, "location", {
      configurable: true,
      writable: true,
      value: {
        ...originalLocation,
        reload: reloadSpy,
        assign: vi.fn(),
      },
    });
  });

  afterEach(() => {
    errSpy.mockRestore();
    Object.defineProperty(window, "location", {
      configurable: true,
      writable: true,
      value: originalLocation,
    });
  });

  it("renders children when no error", () => {
    render(
      <ErrorBoundary>
        <div>healthy child</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText("healthy child")).toBeInTheDocument();
    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it("renders fallback UI when a child throws a non-chunk error", () => {
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("button", { name: /reload page/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /back to home/i })).toBeInTheDocument();
    expect(screen.getByText(/something broke/i)).toBeInTheDocument();
    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it("auto-reloads once on Safari stale-chunk error and shows refresh placeholder", () => {
    render(
      <ErrorBoundary>
        <ChunkBoom />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/refreshing/i)).toBeInTheDocument();
    expect(screen.queryByText(/something broke/i)).not.toBeInTheDocument();
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("gv:chunk-reload-attempted")).toBe("1");
  });

  it("auto-reloads on Chrome stale-chunk error", () => {
    render(
      <ErrorBoundary>
        <ChromeChunkBoom />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/refreshing/i)).toBeInTheDocument();
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it("does NOT loop reload — second stale-chunk error shows full fallback UI", () => {
    sessionStorage.setItem("gv:chunk-reload-attempted", "1");
    render(
      <ErrorBoundary>
        <ChunkBoom />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/something broke/i)).toBeInTheDocument();
    expect(screen.queryByText(/refreshing/i)).not.toBeInTheDocument();
    expect(reloadSpy).not.toHaveBeenCalled();
  });
});
