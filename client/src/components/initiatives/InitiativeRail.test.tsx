import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { InitiativeRail } from "./InitiativeRail";

vi.mock("./InitiativeRailKr", () => ({ InitiativeRailKr: () => <div>KR card</div> }));
vi.mock("./InitiativeRailLinkedWork", () => ({ InitiativeRailLinkedWork: () => <div>Linked card</div> }));
vi.mock("./InitiativeRailPeople", () => ({ InitiativeRailPeople: () => <div>People card</div> }));
vi.mock("./InitiativeRailSettings", () => ({ InitiativeRailSettings: () => <div>Settings card</div> }));

describe("InitiativeRail", () => {
  it("renders all four rail cards in order", () => {
    render(<InitiativeRail workspaceId="ws1" initiativeId="i1" />);
    const html = screen.getByTestId("initiative-rail").innerHTML;
    expect(html.indexOf("KR card")).toBeLessThan(html.indexOf("Linked card"));
    expect(html.indexOf("Linked card")).toBeLessThan(html.indexOf("People card"));
    expect(html.indexOf("People card")).toBeLessThan(html.indexOf("Settings card"));
  });
});
