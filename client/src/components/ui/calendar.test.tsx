import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Calendar } from "./calendar";

// Sohaib's 1360 walk, 2026-09-06: the date picker in the initiative create
// form was the stock shadcn calendar. Its size classes used Tailwind 3
// syntax, so Tailwind 4 dropped them and the cells collapsed to 19px, the
// arrows sat on top of the month name, and nothing wore the editorial kit.

function mount() {
  return render(
    <Calendar mode="single" defaultMonth={new Date(2026, 8, 6)} selected={new Date(2026, 8, 18)} today={new Date(2026, 8, 6)} />,
  );
}

describe("Calendar on the editorial kit", () => {
  it("sets the month name in the serif display face and the year in mono", () => {
    mount();
    expect(screen.getByText("September")).toHaveClass("display");
    expect(screen.getByText("2026")).toHaveClass("mono");
  });

  it("renders the two arrows as kit icon buttons", () => {
    mount();
    expect(screen.getByRole("button", { name: /previous month/i })).toHaveClass("iconbtn");
    expect(screen.getByRole("button", { name: /next month/i })).toHaveClass("iconbtn");
  });

  it("renders the seven weekday headers as mono eyebrows", () => {
    const { container } = mount();
    const heads = container.querySelectorAll(".rdp-weekday");
    expect(heads).toHaveLength(7);
    for (const h of Array.from(heads)) expect(h).toHaveClass("eyebrow");
  });

  it("fills the selected day with ink and marks today in the accent", () => {
    const { container } = mount();
    const selected = container.querySelector('button[data-selected-single="true"]');
    expect(selected).toHaveTextContent("18");
    expect(selected).toHaveClass("bg-(--ink-1)", "text-(--ink-on)");
    const today = container.querySelector('button[data-today="true"]');
    expect(today).toHaveTextContent("6");
    expect(today).toHaveClass("text-(--ed-accent)");
    expect(today).not.toHaveClass("bg-(--ink-1)");
  });

  it("sizes every cell from the kit cell variable and keeps no inline style", () => {
    const { container } = mount();
    // Tailwind 3 syntax (`h-[--cell-size]`) compiles to nothing under Tailwind 4.
    expect(container.querySelector('[class*="[--cell-size]"]')).toBeNull();
    expect(container.querySelector('[class*="--cell-size:2.25rem"]')).not.toBeNull();
    expect(container.querySelectorAll('[class*="size-(--cell-size)"]').length).toBeGreaterThanOrEqual(7 * 6);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});
