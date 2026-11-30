/**
 * The app shell mounts once per session: going from one app page to another
 * swaps the page under the same AppLayout, so the sidebar, the drawer, the
 * command palette and the sidebar's Pace nudge query are not rebuilt on
 * every navigation. The pages and the shell are stubs: only the routing is
 * under test.
 */
import { Suspense, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isCloud } from "@/test/test-utils";

const shell = vi.hoisted(() => ({ mounts: 0 }));
vi.mock("@/layouts/AppLayout", async () => {
  const { useEffect } = await import("react");
  return {
    AppLayout: ({ children }: { children: ReactNode }) => {
      useEffect(() => {
        shell.mounts++;
      }, []);
      return <div data-testid="shell">{children}</div>;
    },
  };
});
vi.mock("posthog-js", () => ({ default: { init: vi.fn(), identify: vi.fn(), group: vi.fn(), reset: vi.fn(), capture: vi.fn() } }));
vi.mock("@/pages/dashboard/PlanList", () => ({ default: () => <p>plans page</p> }));
vi.mock("@/pages/dashboard/Roadmap", () => ({ default: () => <p>roadmap page</p> }));
vi.mock("@/pages/dashboard/CapacityForecasts", () => ({ default: () => <p>forecasts page</p> }));
vi.mock("@/pages/not-found", () => ({ default: () => <p>not found page</p> }));
vi.mock("@/pages/dashboard/Integrations", () => ({ default: () => <p>integrations app page</p> }));
vi.mock("@/pages/IntegrationsPage", () => ({ default: () => <p>integrations marketing page</p> }));

import { Router as AppRoutes } from "./App";

function renderAt(path: string) {
  const location = memoryLocation({ path });
  render(
    <Router hook={location.hook}>
      <Suspense fallback={null}>
        <AppRoutes />
      </Suspense>
    </Router>,
  );
  return (to: string) => act(() => location.navigate(to));
}

beforeEach(() => {
  shell.mounts = 0;
});

describe("the app shell", () => {
  // fails_when=a page route stops being an AppRoute, the shell remounts on navigation, or the 404 lands inside it
  it("stays mounted from one app page to the next, and is not around the 404", async () => {
    const go = renderAt("/plans");
    expect(await screen.findByText("plans page")).toBeInTheDocument();

    go("/roadmap/default");
    expect(await screen.findByText("roadmap page")).toBeInTheDocument();
    expect(screen.queryByText("plans page")).toBeNull();
    expect(screen.getAllByTestId("shell")).toHaveLength(1);
    expect(shell.mounts).toBe(1);

    go("/no-such-page");
    expect(await screen.findByText("not found page")).toBeInTheDocument();
    expect(screen.queryByTestId("shell")).toBeNull();
  });

  // fails_when=the seam's paid pages get a shell of their own
  it.runIf(isCloud)("keeps the same shell from a free page to a paid one", async () => {
    const go = renderAt("/plans");
    expect(await screen.findByText("plans page")).toBeInTheDocument();
    go("/capacity-forecasts");
    expect(await screen.findByText("forecasts page")).toBeInTheDocument();
    expect(screen.getAllByTestId("shell")).toHaveLength(1);
    expect(shell.mounts).toBe(1);
  });

  // fails_when=a signed-out visitor to the paid /integrations gets the sign-in redirect, or a signed-in user loses the shell there
  it.runIf(isCloud)("answers /integrations with the marketing page signed out and the app page signed in", async () => {
    renderAt("/integrations");
    expect(await screen.findByText("integrations marketing page")).toBeInTheDocument();
    expect(screen.queryByTestId("shell")).toBeNull();
    cleanup();

    localStorage.setItem("accessToken", "token");
    try {
      renderAt("/integrations");
      expect(await screen.findByText("integrations app page")).toBeInTheDocument();
      expect(screen.getByTestId("shell")).toBeInTheDocument();
    } finally {
      localStorage.removeItem("accessToken");
    }
  });

  // fails_when=a page wraps itself in AppLayout again, which would render the shell twice
  it("is rendered by AppRoute alone", () => {
    const wraps = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter(
      (file) =>
        file.endsWith(".tsx") &&
        !file.endsWith(".test.tsx") &&
        file !== join("layouts", "AppRoute.tsx") &&
        /<AppLayout\b/.test(readFileSync(join(__dirname, file), "utf8")),
    );
    expect(wraps).toEqual([]);
  });
});
