import { isCloud } from "@/test/test-utils";
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/test-utils";
import NotFound from "./not-found";

// Queried within role "main": PublicShell's navbar also has "Request access"
// and "Home" links, so an unscoped query would match two elements
// (controller ruling R6 / pitfalls rule 8).
describe("404", () => {
  it.runIf(isCloud)("is editorial, noindex, and links home and to the waitlist; no dev copy", () => {
    renderWithProviders(<NotFound />, { initialPath: "/nope" });
    const main = within(screen.getByRole("main"));
    expect(document.querySelector(".editorial")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/couldn’t find this page/i);
    expect(main.getByRole("link", { name: /back to the home page/i })).toHaveAttribute("href", "/");
    expect(main.getByRole("link", { name: /request access/i })).toHaveAttribute("href", "/waitlist");
    expect(screen.queryByText(/router/i)).toBeNull();
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
  });
});
