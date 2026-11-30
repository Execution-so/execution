import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useResizeObserver } from "./use-resize-observer";

type Callback = (entries: Array<{ contentRect: { width: number; height: number } }>) => void;
let callbacks: Callback[] = [];
const original = globalThis.ResizeObserver;

beforeEach(() => {
  callbacks = [];
  (globalThis as any).ResizeObserver = class {
    constructor(cb: Callback) {
      callbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  };
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    cb(0);
    return 0;
  });
});

afterEach(() => {
  (globalThis as any).ResizeObserver = original;
  vi.restoreAllMocks();
});

// The roadmap body mounts only after its data loads, so the hook must start
// measuring an element that was not there on the first render.
function LateBox() {
  const [shown, setShown] = useState(false);
  const [ref, size] = useResizeObserver<HTMLDivElement>();
  return (
    <>
      <button onClick={() => setShown(true)}>show</button>
      {shown && <div ref={ref} />}
      <span data-testid="h">{size.height}</span>
    </>
  );
}

describe("useResizeObserver", () => {
  it("measures an element that mounts after the first render", () => {
    render(<LateBox />);
    act(() => screen.getByText("show").click());
    expect(callbacks).toHaveLength(1);
    act(() => callbacks[0]([{ contentRect: { width: 800, height: 600 } }]));
    expect(screen.getByTestId("h").textContent).toBe("600");
  });
});
