/**
 * The row move confirm (DS18): one row per change with its label, old and new
 * value, the Undo hint, Move focused first; in "Move to row…" a row list first.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@/test/test-utils";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { RoadmapRowMoveDialog } from "./RoadmapRowMoveDialog";

const copy = roadmapCopy.rowMove;
const CHANGES = [
  { label: copy.fields.keyResult, from: "Grow pipeline", to: "Cut churn" },
  { label: copy.fields.dates, from: "Jul 1 - Sep 15", to: "Aug 1 - Oct 15" },
];

function setup(props: Partial<Parameters<typeof RoadmapRowMoveDialog>[0]> = {}) {
  const handlers = { onConfirm: vi.fn(), onCancel: vi.fn(), onPickRow: vi.fn() };
  render(<RoadmapRowMoveDialog open title="Creative vetting" changes={CHANGES} {...handlers} {...props} />);
  return handlers;
}

describe("RoadmapRowMoveDialog", () => {
  // protects=DS18
  it("shows one row per change with its label, old and new value, and the Undo hint", () => {
    setup();
    const dialog = screen.getByRole("alertdialog", { name: copy.confirmTitle("Creative vetting") });
    const items = within(dialog).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAccessibleName(copy.change(copy.fields.keyResult, "Grow pipeline", "Cut churn"));
    expect(items[1]).toHaveAccessibleName(copy.datesChange("Jul 1 - Sep 15", "Aug 1 - Oct 15"));
    const label = within(items[0]).getByText(copy.fields.keyResult);
    expect(label).toHaveClass("label");
    expect(within(items[0]).getByText("Grow pipeline").style.color).toBe("var(--ink-3)");
    expect(within(items[0]).getByText("Cut churn").style.color).toBe("var(--ink-1)");
    expect(within(dialog).getByText(copy.undoHint)).toBeInTheDocument();
  });

  it("focuses Move first; Move confirms", () => {
    const { onConfirm } = setup();
    const move = screen.getByRole("button", { name: copy.confirm });
    expect(move).toHaveFocus();
    expect(move).toHaveClass("btn-ink");
    fireEvent.click(move);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("Cancel and Escape cancel", () => {
    const { onCancel, onConfirm } = setup();
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("with rows, lists them to pick from first, with no Move", () => {
    const { onPickRow } = setup({ changes: [], rows: [{ key: "kr-2", title: "Cut churn" }, { key: "kr-3", title: "Ship faster" }] });
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(copy.pickRow)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: copy.confirm })).toBeNull();
    const pick = within(dialog).getByRole("button", { name: "Ship faster" });
    expect(pick.className).toContain("pointer-coarse:min-h-11");
    fireEvent.click(pick);
    expect(onPickRow).toHaveBeenCalledWith("kr-3");
  });
});
