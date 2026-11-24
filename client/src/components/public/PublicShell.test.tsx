import { isCloud } from "@/test/test-utils";
import { describe, expect, it, vi, afterEach } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import { PublicShell } from "./PublicShell";

vi.mock("@/components/PublicNavbar", () => ({ PublicNavbar: () => <nav data-testid="nav" /> }));
vi.mock("@/components/Footer", () => ({ Footer: () => <footer data-testid="footer" /> }));

const originalScrollIntoView = Element.prototype.scrollIntoView;

afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
});

describe("PublicShell", () => {
  it("keeps the .editorial scope class on its root (E3)", () => {
    const { container } = renderWithProviders(<PublicShell><p>x</p></PublicShell>);
    expect(container.firstElementChild).toHaveClass("editorial");
  });

  it.runIf(isCloud)("renders a skip link that targets main#content, then nav, main and footer in order", () => {
    renderWithProviders(<PublicShell><p>hi</p></PublicShell>);
    const skip = screen.getByRole("link", { name: /skip to content/i });
    expect(skip).toHaveAttribute("href", "#content");
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "content");
    expect(screen.getByTestId("nav").compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(main.compareDocumentPosition(screen.getByTestId("footer")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("scrolls to the hash target on mount", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    window.location.hash = "#drift";
    renderWithProviders(<PublicShell><section id="drift">x</section></PublicShell>, { initialPath: "/#drift" });
    await new Promise((r) => setTimeout(r, 0));
    expect(scrollIntoView).toHaveBeenCalled();
    window.location.hash = "";
  });

  it("survives a hash that is not a valid selector (the #_=_ OAuth artefact)", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    window.location.hash = "#_=_";
    expect(() =>
      renderWithProviders(<PublicShell><section id="drift">x</section></PublicShell>, {
        initialPath: "/#_=_",
      }),
    ).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(scrollIntoView).not.toHaveBeenCalled();
    window.location.hash = "";
  });

  it("scrolls to a hash target set after mount when history is patched (same-page anchor click)", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderWithProviders(<PublicShell><section id="how">x</section></PublicShell>);
    await new Promise((r) => setTimeout(r, 0));
    scrollIntoView.mockClear();
    window.location.hash = "#how";
    window.dispatchEvent(new Event("pushState"));
    await new Promise((r) => setTimeout(r, 0));
    expect(scrollIntoView).toHaveBeenCalled();
    window.location.hash = "";
  });
});
