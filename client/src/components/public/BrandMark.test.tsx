import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BRAND } from "@shared/brand";
import { BrandMark } from "./BrandMark";

const base = BRAND.name.replace(/\.so$/, "");

describe("BrandMark", () => {
  it("renders an svg with an accessible title and the wordmark", () => {
    render(<BrandMark withWordmark />);
    expect(screen.getByRole("img", { name: BRAND.name })).toBeInTheDocument();
    expect(screen.getByText(base, { selector: ".wordmark" })).toBeInTheDocument();
  });
  it("renders the mark alone", () => {
    render(<BrandMark />);
    expect(screen.queryByText(base, { selector: ".wordmark" })).toBeNull();
  });
});
