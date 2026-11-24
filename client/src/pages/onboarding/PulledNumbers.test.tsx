import { it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw-server";
import { PulledNumbers } from "./PulledNumbers";

const reads = [
  { tool: "posthog", metricKey: "wau", label: "Weekly active users", value: 8400, unit: "count" },
];

it("renders a row per read with formatted value and source", () => {
  render(<PulledNumbers reads={reads} conversationId="c1" workspaceId="ws" />);
  expect(screen.getByText("Weekly active users")).toBeInTheDocument();
  expect(screen.getByText("8,400")).toBeInTheDocument();
  expect(screen.getByText(/PostHog/i)).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /flag weekly active users as wrong/i }),
  ).toBeInTheDocument();
});

it("on flag success, swaps to the ack and keeps the row", async () => {
  server.use(http.post("/api/onboarding/read-gaps", () => HttpResponse.json({ success: true })));
  render(<PulledNumbers reads={reads} conversationId="c1" workspaceId="ws" />);
  await userEvent.click(
    screen.getByRole("button", { name: /flag weekly active users as wrong/i }),
  );
  await waitFor(() =>
    expect(screen.getByText(/we'll review this read/i)).toBeInTheDocument(),
  );
  expect(screen.getByText("Weekly active users")).toBeInTheDocument(); // row stays
});

it("on flag failure, the button returns to normal", async () => {
  server.use(
    http.post("/api/onboarding/read-gaps", () =>
      HttpResponse.json({ success: false }, { status: 500 }),
    ),
  );
  render(<PulledNumbers reads={reads} conversationId="c1" workspaceId="ws" />);
  await userEvent.click(
    screen.getByRole("button", { name: /flag weekly active users as wrong/i }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: /flag weekly active users as wrong/i }),
    ).toBeEnabled(),
  );
});

it("renders nothing when reads is empty", () => {
  const { container } = render(
    <PulledNumbers reads={[]} conversationId="c1" workspaceId="ws" />,
  );
  expect(container).toBeEmptyDOMElement();
});
