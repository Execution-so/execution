import { isCloud } from "@/test/test-utils";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, fireEvent, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { PublicNavbar } from "./PublicNavbar";

function stubViewport(matches: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width") ? matches : !matches, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
}

beforeEach(() => { document.body.style.overflow = ""; });

describe("PublicNavbar", () => {
  it.runIf(isCloud)("links: product pages and GitHub, Log in, Request access, every one a real anchor", () => {
    stubViewport(false);
    renderWithProviders(<PublicNavbar />, { initialPath: "/pricing" });
    for (const [name, href] of [["Product", "/product"], ["Pace", "/#pace"], ["Integrations", "/integrations"], ["Open source", "/#open-source"], ["GitHub Private", "https://github.com/Execution-so/execution"], ["Pricing", "/pricing"], ["Log in", "/login"], ["Request access", "/waitlist"]] as const) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute("aria-current", "page");
  });

  it.runIf(isCloud)("mobile: the menu button opens a sheet, Escape closes it and returns focus, body scroll is locked while open", () => {
    stubViewport(true);
    renderWithProviders(<PublicNavbar />, { initialPath: "/pricing" });
    const button = screen.getByRole("button", { name: /menu/i });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "GitHub Private" })).toHaveAttribute("target", "_blank");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(document.body.style.overflow).toBe("hidden");
    const sheet = screen.getByRole("dialog", { name: /menu/i });
    expect(sheet).toContainElement(screen.getAllByRole("link", { name: "Request access" }).at(-1)!);
    expect(within(sheet).getByRole("link", { name: "Pricing" })).toHaveAttribute("aria-current", "page");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(button);
  });

  it.runIf(isCloud)("mobile: tapping a link closes the sheet", () => {
    stubViewport(true);
    renderWithProviders(<PublicNavbar />);
    fireEvent.click(screen.getByRole("button", { name: /menu/i }));
    fireEvent.click(screen.getAllByRole("link", { name: "Pricing" }).at(-1)!);
    expect(screen.getByRole("button", { name: /menu/i })).toHaveAttribute("aria-expanded", "false");
  });

  it.runIf(isCloud)("mobile: Tab is trapped in the open sheet (last link wraps to the menu button, shift+Tab wraps back)", () => {
    stubViewport(true);
    renderWithProviders(<PublicNavbar />);
    const button = screen.getByRole("button", { name: /menu/i });
    fireEvent.click(button);
    const sheet = screen.getByRole("dialog", { name: /menu/i });
    const last = within(sheet).getByRole("link", { name: "Request access" });
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    // focus that escaped the group (the wordmark link, first in the DOM) is pulled back to the button
    screen.getAllByRole("link")[0].focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(button);
  });

  it.runIf(isCloud)("desktop nav waits until lg (1024px) so 768-1000px tablet widths use the mobile drawer instead of crowding", () => {
    stubViewport(false);
    renderWithProviders(<PublicNavbar />, { initialPath: "/" });
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(nav.className).toContain("lg:flex");
    expect(nav.className).not.toContain("md:flex");
  });
});
