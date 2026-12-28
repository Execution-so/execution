import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BRAND } from "@shared/brand";
import { renderHook } from "@testing-library/react";
import {
  JoinRequestOffer,
  JoinRequests,
  KrContributesTo,
  PlanCard,
  UpgradeMenuItem,
  WhereWereWe,
  editionNav,
  openUpgrade,
  useKrRollUps,
  useParentKrLink,
  usePlansView,
} from "./edition.public";
import { UpgradePrompt } from "./edition-shell.public";

// protects=the free edition sells nothing in the app: one quiet line under the Settings nav says what Cloud adds, and that is all;
// fails_when=the self-host line goes missing or points somewhere else, or the free edition grows an upgrade prompt, a menu entry or a paid nav item.
describe("the free edition's seam", () => {
  it("shows the one line on what Cloud adds, linked to the site", () => {
    render(<PlanCard tier="free" />);
    const link = screen.getByRole("link", { name: "Get alerts and Pace memory on Cloud." });
    expect(link).toHaveAttribute("href", BRAND.url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByTestId("settings-cloud-note")).toHaveClass("caption");
  });

  it("has no upgrade prompt, no upgrade menu entry and no paid nav item", () => {
    expect(openUpgrade).toBeNull();
    expect(editionNav).toEqual([]);
    const { container } = render(
      <>
        <UpgradePrompt />
        <UpgradeMenuItem />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  // protects=Pace's where we left off card is paid: the free edition's chat keeps its plain greeting;
  // fails_when=the public seam renders anything for it.
  it("renders no where we left off card", () => {
    const { container } = render(<WhereWereWe onResume={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  // protects=domain join requests are Cloud only: a self-hosted server closes sign up after its first account;
  // fails_when=the public seam ships the onboarding offer or the Settings card.
  it("has no join request offer and no join requests card", () => {
    expect(JoinRequestOffer).toBeNull();
    expect(JoinRequests).toBeNull();
  });

  // protects=a free plan stands on its own: no field in the Key Result forms, no block on the Key Result page, no extra Plans view, no rows from other plans;
  // fails_when=the public seam offers any of them.
  it("adds nothing to the plan and Key Result pages", () => {
    expect(KrContributesTo).toBeNull();
    expect(renderHook(() => useParentKrLink("w1", "t1")).result.current).toBeNull();
    expect(renderHook(() => usePlansView()).result.current).toBeNull();
    expect(renderHook(() => useKrRollUps("w1", "p1")).result.current).toBeNull();
  });
});
