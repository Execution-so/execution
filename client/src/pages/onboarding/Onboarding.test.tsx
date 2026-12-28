import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { server } from "@/test/msw-server";
import { renderWithProviders, screen, waitFor, fireEvent, act, isCloud } from "@/test/test-utils";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { MockEventSource } from "@/test/mock-event-source";
import Onboarding from "./Onboarding";
import { ONBOARDING_REFINE_PROMPT, ONBOARDING_DISCARD_PROMPT } from "@shared/onboarding";

vi.mock("framer-motion", async (importOriginal) => {
  const { buildFramerMotionMock } = await import("@/test/framer-motion-mock");
  return buildFramerMotionMock(await importOriginal());
});

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

// Shared spy so tests can assert refreshUser was called (and when) without
// re-mocking the module per test.
const refreshUserMock = vi.fn(async () => {});
// The workspace's role, switchable per test: the interview is the owner's.
const authWorkspace = vi.hoisted(() => ({ role: "owner" }));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "user-1", fullName: "Test User", email: "test@example.com" },
    currentWorkspace: { id: "ws-1", name: "Test Workspace", role: authWorkspace.role },
    refreshWorkspaces: vi.fn(async () => {}),
    refreshUser: refreshUserMock,
  }),
}));

// Capture setLocation calls from wouter's useLocation for navigation assertions.
let capturedSetLocation: string | null = null;
vi.mock("wouter", async (importOriginal) => {
  const real = await importOriginal<typeof import("wouter")>();
  return {
    ...real,
    useLocation: () => ["/onboarding", (path: string) => { capturedSetLocation = path; }],
  };
});

// Default config handler: flag OFF so existing Part-2 tests keep their
// byte-compat auto-skip behavior through the new config gate. Flag-ON / pending
// tests override this with server.use(...).
const CONFIG_OFF = http.get("/api/onboarding/config", () =>
  HttpResponse.json({
    success: true,
    data: { connectReadingEnabled: false, composioConnectEnabled: false, signalEngineEnabled: false },
  }),
);

beforeEach(() => {
  localStorage.setItem("accessToken", "test-token");
  capturedSetLocation = null;
  refreshUserMock.mockClear();
  sessionStorage.clear();
  // Default draft handler: returns null so existing tests aren't affected by
  // the useOnboardingDraft hook now present in the orchestrator.
  server.use(
    http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: null } })),
    CONFIG_OFF,
    http.get("/api/join-requests/offer", () =>
      HttpResponse.json({ success: true, data: { state: "none", domain: "example.com", email: "test@example.com" } }),
    ),
  );
});

afterEach(() => {
  sessionStorage.clear();
});

// The interview as the quick start links to it. A self-hosted server sends a
// new account without it on to the quick start (see "where a new account starts").
const INTERVIEW = "/onboarding?interview=1";

// What a self-hosted install answers: it offers sample data, and says whether a model can be reached.
const selfHostedConfig = ({ aiConfigured }: { aiConfigured: boolean }) =>
  http.get("/api/onboarding/config", () =>
    HttpResponse.json({
      success: true,
      data: {
        connectReadingEnabled: false, composioConnectEnabled: false, signalEngineEnabled: false,
        sampleDataAvailable: true, aiConfigured,
      },
    }),
  );

// Q1 has no chips any more, so every flow answers it by typing.
function answerQ1() {
  fireEvent.change(screen.getByLabelText("Message Pace"), {
    target: { value: "B2B SaaS for restaurant inventory" },
  });
  fireEvent.click(screen.getByLabelText("Send message"));
}

describe("Onboarding orchestrator", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it("shows the kit error line, no em dash, when the onboarding call fails", async () => {
    server.use(http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: false, error: "boom" }, { status: 500 })));
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText("Something went wrong. Try again?")).toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/[\u2013\u2014]/);
  });

  it("tells the user Pace cannot answer right now when the server reports ai_unavailable", async () => {
    server.use(http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: false, error: "ai_unavailable" }, { status: 503 })));
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText("I cannot answer right now. Send that again in a minute.")).toBeInTheDocument());
  });

  it("shows the trial-ended line when /api/pulse/onboarding answers 402 TRIAL_ENDED", async () => {
    const line = "This workspace is read-only. An owner or admin can choose Team or Business in Billing. Unpaid workspaces are deleted 90 days after the trial or plan ends.";
    server.use(
      http.post("/api/pulse/onboarding", () =>
        HttpResponse.json({ success: false, code: "TRIAL_ENDED", error: line }, { status: 402 }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText(line)).toBeInTheDocument());
  });

  // fails_when=a self-hosted server with no AI key tells the user to send it again in a minute, which never works
  it("says the server has no AI key, and where one goes, when a self-hosted server reports ai_not_configured", async () => {
    server.use(
      selfHostedConfig({ aiConfigured: true }),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: false, error: "ai_not_configured" }, { status: 503 })),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await screen.findByRole("button", { name: "Start with sample data" });
    answerQ1();
    await waitFor(() => expect(screen.getByText(/Pace has no AI key on this server yet/)).toBeInTheDocument());
    expect(screen.getByText(/Add a key to the server's \.env file/)).toBeInTheDocument();
    expect(screen.queryByText(/Send that again in a minute/)).toBeNull();
  });

  // fails_when=a Cloud user is told to edit a .env file they cannot reach
  it("keeps the outage line on Cloud, where a missing key is not the user's to fix", async () => {
    server.use(
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({
          success: true,
          data: { connectReadingEnabled: false, composioConnectEnabled: false, signalEngineEnabled: false, aiConfigured: false },
        }),
      ),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: false, error: "ai_not_configured" }, { status: 503 })),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText("I cannot answer right now. Send that again in a minute.")).toBeInTheDocument());
    expect(screen.queryByText(/\.env/)).toBeNull();
  });

  // fails_when=a refused AI key (401) tells the user to send it again in a minute, which never works
  it("says the server's AI key was refused, and where it lives, on a self-hosted server", async () => {
    server.use(
      selfHostedConfig({ aiConfigured: true }),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: false, error: "ai_key_rejected" }, { status: 503 })),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await screen.findByRole("button", { name: "Start with sample data" });
    answerQ1();
    await waitFor(() => expect(screen.getByText(/turned down this server's AI key/)).toBeInTheDocument());
    expect(screen.queryByText(/Send that again in a minute/)).toBeNull();
  });

  it("on Cloud, a refused AI key is a problem on our side, with no .env and no retry in a minute", async () => {
    server.use(http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: false, error: "ai_key_rejected" }, { status: 503 })));
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText(/a problem on our side/)).toBeInTheDocument());
    expect(screen.queryByText(/\.env|Send that again in a minute/)).toBeNull();
  });

  // fails_when=the interview takes answers on a server that cannot read them
  it("says so before the first answer, and stops taking answers, when a self-hosted server has no AI key", async () => {
    server.use(selfHostedConfig({ aiConfigured: false }));
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    const notice = await screen.findByText(/Pace has no AI key on this server yet/);
    expect(notice).toHaveTextContent(/start below with three Key Results or with sample data, and add a key later/);
    fireEvent.change(screen.getByLabelText("Message Pace"), { target: { value: "B2B SaaS" } });
    expect(screen.getByLabelText("Send message")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start with sample data" })).toBeInTheDocument();
  });

  it("shows no notice, and takes answers, when the config reports a key", async () => {
    server.use(
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({
          success: true,
          data: { connectReadingEnabled: false, composioConnectEnabled: false, signalEngineEnabled: false, aiConfigured: true },
        }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    fireEvent.change(screen.getByLabelText("Message Pace"), { target: { value: "B2B SaaS" } });
    await waitFor(() => expect(screen.getByLabelText("Send message")).toBeEnabled());
    expect(screen.queryByText(/Pace has no AI key/)).toBeNull();
  });

  describe("the draft stream", () => {
    const LAST_ANSWER = http.post("/api/pulse/onboarding", () =>
      HttpResponse.json({ success: true, data: {
        response: "Got it.",
        extractedState: {
          companyDescription: "x", headcount: 1, stage: "Startup", annualGoals: ["g"],
          challenges: ["c"], teamStructure: "t", cadence: "q",
        },
        isComplete: true,
        chips: null,
        conversationId: "conv-1",
      } }),
    );
    const DRAFT_FAILED = "I could not draft the strategy. Let us try one more time.";
    const DRAFT = {
      planId: "plan-1", planName: "12-Month Strategy", timePeriodStart: "2026-05-10", timePeriodEnd: "2027-05-10",
      createdAt: "2026-05-10T12:00:00Z", focusArea: "Retention", insight: "Lead with retention.", initiatives: [],
      objectives: [1, 2, 3].map((i) => ({ id: `o${i}`, title: `Obj ${i}`, description: `Why ${i}`, orderIndex: i,
        keyResults: [{ id: `kr${i}`, title: `KR ${i}`, target: "100", baseline: "0", unit: "%", orderIndex: 0 }] })),
    };

    // The last answer is in and the stream is open: the processing screen is up.
    async function openStream(): Promise<MockEventSource> {
      MockEventSource.__lastInstance = null;
      answerQ1();
      await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN), { timeout: 3000 });
      return MockEventSource.__lastInstance!;
    }

    // What the server holds once a stream has delivered: the review screen reads it back.
    function draftOnceDelivered() {
      const state = { delivered: false };
      server.use(http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: state.delivered ? DRAFT : null } })));
      return state;
    }

    // fails_when=the first plan never opens for review once the stream completes
    it("opens the review screen on the draft the stream delivers", async () => {
      server.use(LAST_ANSWER);
      const saved = draftOnceDelivered();
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      const es = await openStream();
      saved.delivered = true;
      act(() => es.__emit("complete", { draft: DRAFT, isFallback: false }));
      await waitFor(() => expect(screen.getAllByText("Obj 1").length).toBeGreaterThan(0), { timeout: 3000 });
      expect(screen.queryByText(/I hit a snag/)).toBeNull();
    });

    // fails_when=a stream that cannot open leaves the person on the processing screen for good, or asks a route that is gone
    it("says the draft failed when the stream cannot open, and asks no other route for one", async () => {
      let otherRouteCalls = 0;
      server.use(
        LAST_ANSWER,
        http.post("/api/pulse/generate-okrs/stream/token", () => HttpResponse.json({ error: "boom" }, { status: 500 })),
        http.post("/api/pulse/generate-okrs", () => {
          otherRouteCalls++;
          return HttpResponse.json({ success: true, isFallback: false, draft: DRAFT });
        }),
      );
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      answerQ1();
      await waitFor(() => expect(screen.getByText(DRAFT_FAILED)).toBeInTheDocument(), { timeout: 3000 });
      expect(screen.queryByText(/Loading your draft/)).toBeNull();
      expect(otherRouteCalls).toBe(0);
    });

    it("says the draft failed when the open stream drops", async () => {
      server.use(LAST_ANSWER);
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      const es = await openStream();
      act(() => es.__emitTransportError());
      expect(await screen.findByText(DRAFT_FAILED)).toBeInTheDocument();
      expect(screen.queryByRole("heading", { level: 1, name: /Building your strategy/i })).toBeNull();
    });

    // fails_when=after a failed draft the person cannot get one without reloading the page
    it("drafts again on the person's next message", async () => {
      server.use(LAST_ANSWER);
      const saved = draftOnceDelivered();
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      const first = await openStream();
      act(() => first.__emitTransportError());
      await screen.findByText(DRAFT_FAILED);

      const second = await openStream();
      expect(second).not.toBe(first);
      saved.delivered = true;
      act(() => second.__emit("complete", { draft: DRAFT, isFallback: false }));
      await waitFor(() => expect(screen.getAllByText("Obj 1").length).toBeGreaterThan(0), { timeout: 3000 });
    });

    // fails_when=a key removed mid-interview reads as "I hit a snag (Code: ai_not_configured)"
    it("says the server has no AI key when the open stream reports it", async () => {
      MockEventSource.__lastInstance = null;
      server.use(selfHostedConfig({ aiConfigured: true }), LAST_ANSWER);
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      await screen.findByRole("button", { name: "Start with sample data" });
      answerQ1();
      await waitFor(() => expect(MockEventSource.__lastInstance?.readyState).toBe(MockEventSource.OPEN), { timeout: 3000 });
      act(() => MockEventSource.__lastInstance!.__emit("error", { code: "ai_not_configured", message: "No AI key is configured" }));
      expect(await screen.findByText(/Pace has no AI key on this server yet/)).toBeInTheDocument();
      expect(screen.queryByText(/I hit a snag/)).toBeNull();
    });

    it("gives the server's code when the open stream reports another failure", async () => {
      server.use(LAST_ANSWER);
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      const es = await openStream();
      act(() => es.__emit("error", { code: "persist_failed", message: "x" }));
      expect(await screen.findByText(/I hit a snag drafting your strategy.*Code: persist_failed/)).toBeInTheDocument();
      expect(screen.queryByText(DRAFT_FAILED)).toBeNull();
    });
  });

  it("keeps the drafted-in seconds across a reload of the success screen", async () => {
    sessionStorage.setItem("onboarding-session", JSON.stringify({ messages: [], conversationId: "conv-1", chips: [], screen: "success", elapsed: 42 }));
    server.use(
      http.get("/api/onboarding/draft", () =>
        HttpResponse.json({
          success: true,
          data: {
            draft: {
              planId: "plan-1", planName: "12-Month Strategy", timePeriodStart: "2026-05-10", timePeriodEnd: "2027-05-10",
              createdAt: "2026-05-10T12:00:00Z", focusArea: "Retention", insight: "Lead with retention.", initiatives: [],
              objectives: [1, 2, 3].map((i) => ({ id: `o${i}`, title: `Obj ${i}`, description: `Why ${i}`, orderIndex: i,
                keyResults: [{ id: `kr${i}`, title: `KR ${i}`, target: "100", baseline: "0", unit: "%", orderIndex: 0 }] })),
            },
          },
        }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await waitFor(() => expect(screen.getAllByText(/Drafted in 42s/i).length).toBeGreaterThan(0));
  });

  // The connect step leaves for GitHub and comes back here with the answer in the address.
  it.each([
    ["installation_already_linked", "That GitHub installation is already linked to another workspace."],
    ["callback_failed", "GitHub could not be connected. Try again?"],
  ])("back from GitHub with %s: says so, and clears the address", async (reason, message) => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    window.history.replaceState(null, "", `/onboarding?github=error&reason=${reason}`);
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await waitFor(() => expect(error).toHaveBeenCalledWith(message));
    expect(window.location.search).toBe("");
  });

  it("back from GitHub with the install done: no error, and the address is cleared", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    window.history.replaceState(null, "", "/onboarding?github=installed&action=install");
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(error).not.toHaveBeenCalled();
  });

  it("renders Q1 with no chips: the company question is answered in the user's own words", () => {
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    expect(screen.getByText(/what does your company actually do/i)).toBeInTheDocument();
    expect(screen.getByText(/draft your company's OKRs/i)).toBeInTheDocument();
    expect(screen.queryByText("Two-sided marketplace")).toBeNull();
    expect(screen.queryByText("B2B SaaS")).toBeNull();
    expect(screen.queryByRole("button", { name: /Something else/ })).toBeNull();
  });

  it("isComplete → connect → auto-skip → processing, without further user action", async () => {
    server.use(
      http.post("/api/pulse/onboarding", () =>
        HttpResponse.json({ success: true, data: {
          response: "Got it.",
          extractedState: {
            companyDescription: "marketplace",
            headcount: 12,
            stage: "Startup",
            annualGoals: ["growth"],
            challenges: ["sales"],
            teamStructure: "8 eng",
            cadence: "quarterly",
          },
          isComplete: true,
          chips: null,
          conversationId: "conv-1",
        } }),
      ),
      // The mock stream opens and says nothing, so the processing screen holds.
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    // ONE user action: answering the final question. The connect + reading
    // steps auto-skip (Part 2), so processing must appear with no further
    // clicks — that's the assertion.
    answerQ1();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /Building your strategy/i })).toBeInTheDocument(),
    );
  });

  it("isComplete flow calls nextScreenAfterConnect (proves the connect-state transition fired)", async () => {
    const stepperModule = await import("./stepper");
    const spy = vi.spyOn(stepperModule, "nextScreenAfterConnect");

    server.use(
      http.post("/api/pulse/onboarding", () =>
        HttpResponse.json({ success: true, data: {
          response: "Got it.",
          extractedState: {
            companyDescription: "marketplace",
            headcount: 12,
            stage: "Startup",
            annualGoals: ["growth"],
            challenges: ["sales"],
            teamStructure: "8 eng",
            cadence: "quarterly",
          },
          isComplete: true,
          chips: null,
          conversationId: "conv-1",
        } }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /Building your strategy/i })).toBeInTheDocument(),
    );
    expect(spy).toHaveBeenCalled(); // traversal through connect → nextScreenAfterConnect(0)
  });

  it("null conversationId on isComplete: rewinds to conversation screen without crashing", async () => {
    server.use(
      http.post("/api/pulse/onboarding", () =>
        HttpResponse.json({ success: true, data: {
          response: "Got it.",
          extractedState: {
            companyDescription: "marketplace",
            headcount: 12,
            stage: "Startup",
            annualGoals: ["growth"],
            challenges: ["sales"],
            teamStructure: "8 eng",
            cadence: "quarterly",
          },
          isComplete: true,
          chips: null,
          conversationId: null, // ← missing conversationId
        } }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();

    // Wait for "Got it." to appear — this only renders after the MSW response
    // has landed and setMessages appended the assistant turn. At that point the
    // component is in screen="connect" with conversationId=null. The defensive
    // effect (screen=connect && !conversationId → setScreen("conversation"))
    // fires in the next React flush. Without that effect the component would
    // stay on a connect/processing limb that returns null and never renders the
    // conversation tree — this assertion would FAIL (timeout) in a broken build.
    await waitFor(() =>
      expect(screen.getByText("Got it.")).toBeInTheDocument(),
    );

    // Now that the response has settled, the rewind must have completed: the
    // conversation screen is visible again and the processing screen is absent.
    expect(screen.getByText(/what does your company actually do/i)).toBeInTheDocument();
    // Confirm processing screen was NOT reached (startGeneration bailed out early).
    expect(screen.queryByRole("heading", { level: 1, name: /Building your strategy/i })).not.toBeInTheDocument();
  });

  it("teamName excluded from filledCount: okrScope+teamName+1 other field → question 3 of 9, not 4", async () => {
    // okrScope="team" and teamName="Product" are set simultaneously, but teamName
    // is NOT an interview question — only okrScope counts. With companyDescription
    // also set, filledCount = 2 → questionNumber = 3.
    server.use(
      http.post("/api/pulse/onboarding", () =>
        HttpResponse.json({ success: true, data: {
          response: "Got it. What's your company stage?",
          extractedState: {
            companyDescription: "marketplace",
            userRole: null,
            okrScope: "team",
            teamName: "Product",
            headcount: null,
            stage: null,
            annualGoals: null,
            challenges: null,
            teamStructure: null,
            cadence: null,
          },
          isComplete: false,
          chips: null,
          conversationId: "conv-1",
        } }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() =>
      expect(screen.getByText(/question 3 of 9/i)).toBeInTheDocument(),
    );
    // Regression guard: if teamName were counted, this would show question 4 of 9.
    expect(screen.queryByText(/question 4 of 9/i)).toBeNull();
  });

  it("derives questionNumber from extractedState filled fields", async () => {
    server.use(
      http.post("/api/pulse/onboarding", () =>
        HttpResponse.json({ success: true, data: {
          response: "Got it. Q2?",
          extractedState: {
            companyDescription: "marketplace",
            headcount: null,
            stage: null,
            annualGoals: null,
            challenges: null,
            teamStructure: null,
            cadence: null,
          },
          isComplete: false,
          chips: null,
          conversationId: "conv-1",
        } }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() =>
      expect(screen.getByText(/question 2 of 9/i)).toBeInTheDocument(),
    );
  });
});

// ---------------------------------------------------------------------------
// Phase 2: commit / discard / refine / rehydration
// ---------------------------------------------------------------------------

const DRAFT_3OBJ = {
  planId: "p1",
  planName: "12-Month Strategy",
  timePeriodStart: "2026-05-10",
  timePeriodEnd: "2027-05-10",
  createdAt: new Date().toISOString(),
  focusArea: "Growth",
  insight: "lead with retention",
  objectives: [
    { id: "o1", title: "O1", description: "d", orderIndex: 0, keyResults: [{ id: "kr1", title: "KR1", target: "100", baseline: "0", unit: "%", orderIndex: 0 }] },
    { id: "o2", title: "O2", description: "d", orderIndex: 1, keyResults: [{ id: "kr2", title: "KR2", target: "100", baseline: "0", unit: "%", orderIndex: 0 }] },
    { id: "o3", title: "O3", description: "d", orderIndex: 2, keyResults: [{ id: "kr3", title: "KR3", target: "100", baseline: "0", unit: "%", orderIndex: 0 }] },
  ],
  initiatives: [],
};

const DRAFT_4OBJ = {
  ...DRAFT_3OBJ,
  objectives: [
    ...DRAFT_3OBJ.objectives,
    { id: "o4", title: "O4", description: "d", orderIndex: 3, keyResults: [{ id: "kr4", title: "KR4", target: "100", baseline: "0", unit: "%", orderIndex: 0 }] },
  ],
};

describe("Onboarding orchestrator — Phase 2 commit/discard/refine", () => {
  beforeEach(() => {
    server.resetHandlers();
    capturedSetLocation = null;
    refreshUserMock.mockClear();
    localStorage.setItem("accessToken", "test-token");
    sessionStorage.clear();
    // Re-install the null-draft default + config-OFF after reset so no stray
    // network errors and the config gate fails-closed to Part-2 behavior.
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: null } })),
      CONFIG_OFF,
    );
  });

  it("commit → setLocation('/dashboard')", async () => {
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: DRAFT_4OBJ } })),
      http.post("/api/onboarding/draft/commit", () =>
        HttpResponse.json({ success: true, planId: "p1" }),
      ),
    );

    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });

    // Wait for draft to load and success screen to render.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Review your first strategy/i })).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("footer-commit"));

    await waitFor(() =>
      expect(capturedSetLocation).toBe("/dashboard"),
    );
  });

  // Bug: backlog.md line 347 (design partner demo 2026-06-23) - the first-time tour
  // (FirstTimeTour.tsx) and SurfaceCoachmarks both gate on
  // currentWorkspace.onboardingCompleted, read from AuthContext's plain
  // useState (not React Query). The commit endpoint flips onboardingCompleted
  // to true server-side, but nothing told AuthContext to refetch - so the
  // dashboard mounted with the stale (false) flag and the tour never fired at
  // first entry. It only appeared later once some unrelated action (Settings,
  // a preference save) happened to call refreshUser(). Root-cause fix:
  // refresh AuthContext's user/workspace snapshot BEFORE navigating away, so
  // whichever surface renders on landing sees the fresh flag immediately.
  it("commit → refreshes AuthContext (refreshUser) before navigating, so the dashboard sees onboardingCompleted=true immediately", async () => {
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: DRAFT_4OBJ } })),
      http.post("/api/onboarding/draft/commit", () =>
        HttpResponse.json({ success: true, planId: "p1" }),
      ),
    );

    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });

    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Review your first strategy/i })).toBeInTheDocument());

    let refreshedBeforeNavigate = false;
    refreshUserMock.mockImplementationOnce(async () => {
      // Captured at call time: setLocation must not have fired yet.
      refreshedBeforeNavigate = capturedSetLocation === null;
    });

    fireEvent.click(screen.getByTestId("footer-commit"));

    await waitFor(() => expect(capturedSetLocation).toBe("/dashboard"));
    expect(refreshUserMock).toHaveBeenCalled();
    expect(refreshedBeforeNavigate).toBe(true);
  });

  it("discard → returns to conversation + appends ONBOARDING_DISCARD_PROMPT", async () => {
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: DRAFT_3OBJ } })),
      http.post("/api/onboarding/draft/discard", () =>
        HttpResponse.json({ success: true }),
      ),
    );

    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });

    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Review your first strategy/i })).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("footer-discard"));
    // The discard AlertDialog opens; click the confirm Discard button.
    fireEvent.click(screen.getByRole("button", { name: /^Discard$/i }));

    // Wait for orchestrator to rewind to conversation with the canned Pace turn.
    await waitFor(() => expect(screen.getByText(ONBOARDING_DISCARD_PROMPT)).toBeInTheDocument());
  });

  it("rehydrates: fresh mount + draft exists → jumps to success screen", async () => {
    // Eng review T2: pin the cross-session rehydration useEffect behavior.
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: DRAFT_3OBJ } })),
    );

    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });

    // Mount starts on the conversation screen; the rehydration useEffect flips
    // to success once draft loads.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Review your first strategy/i })).toBeInTheDocument());
  });

  it("post-refine completion goes straight to processing (refine skips steps 2-3)", async () => {
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: DRAFT_3OBJ } })),
      http.post("/api/pulse/onboarding", () =>
        HttpResponse.json({ success: true, data: {
          response: "Got it — refining now.",
          extractedState: {
            companyDescription: "marketplace",
            headcount: 12,
            stage: "Startup",
            annualGoals: ["growth"],
            challenges: ["sales"],
            teamStructure: "8 eng",
            cadence: "quarterly",
          },
          isComplete: false,
          chips: null,
          conversationId: "conv-1",
        } }),
      ),
    );

    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Review your first strategy/i })).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("footer-refine"));
    await waitFor(() => expect(screen.getByText(ONBOARDING_REFINE_PROMPT)).toBeInTheDocument());

    // pendingRefinement is set; the NEXT extracted-state message re-drafts even
    // though isComplete=false — and lands on processing directly.
    // Adapted: the composer's accessible label is now "Message Pace" (Task 10 brief).
    fireEvent.change(screen.getByLabelText("Message Pace"), {
      target: { value: "Make objective two more ambitious" },
    });
    fireEvent.click(screen.getByLabelText("Send message"));

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /Building your strategy/i })).toBeInTheDocument(),
    );
  });

  // fails_when=isComplete is read before the pending refinement: the interview is already complete,
  // so every reply to a refine message says isComplete true, and the person lands on Connect again.
  it("a refine message whose reply says isComplete goes straight to the draft, never to Connect", async () => {
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: DRAFT_3OBJ } })),
      // Connect is a real screen here (flag ON), not the auto-skip that would hide the detour.
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({ success: true, data: { connectReadingEnabled: true, composioConnectEnabled: true } }),
      ),
      http.get("/api/workspaces/:ws/integrations/catalog", () =>
        HttpResponse.json({ success: true, data: { entries: [], total: 983 } }),
      ),
      http.get("/api/workspaces/:ws/github/installation", () => HttpResponse.json({ success: true, data: null })),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: true, data: ISCOMPLETE_RESPONSE })),
    );

    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Review your first strategy/i })).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("footer-refine"));
    await waitFor(() => expect(screen.getByText(ONBOARDING_REFINE_PROMPT)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Message Pace"), { target: { value: "Make objective two more ambitious" } });
    fireEvent.click(screen.getByLabelText("Send message"));

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /Building your strategy/i })).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Give Pace the tools/i)).not.toBeInTheDocument();
  });

  it("refine → returns to conversation + appends ONBOARDING_REFINE_PROMPT, no /discard or /commit fired", async () => {
    let discardCalled = false;
    let commitCalled = false;
    server.use(
      http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: DRAFT_3OBJ } })),
      http.post("/api/onboarding/draft/discard", () => { discardCalled = true; return HttpResponse.json({ success: true }); }),
      http.post("/api/onboarding/draft/commit", () => { commitCalled = true; return HttpResponse.json({ success: true, planId: "p1" }); }),
    );

    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });

    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Review your first strategy/i })).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("footer-refine"));

    await waitFor(() => expect(screen.getByText(ONBOARDING_REFINE_PROMPT)).toBeInTheDocument());
    expect(discardCalled).toBe(false);
    expect(commitCalled).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 10: config gate + flag-gated real screens + sessionStorage survival
// ---------------------------------------------------------------------------

// The complete extractedState shape the isComplete tests above use.
const COMPLETE_STATE = {
  companyDescription: "marketplace",
  headcount: 12,
  stage: "Startup",
  annualGoals: ["growth"],
  challenges: ["sales"],
  teamStructure: "8 eng",
  cadence: "quarterly",
};

const ISCOMPLETE_RESPONSE = {
  response: "Got it.",
  extractedState: COMPLETE_STATE,
  isComplete: true,
  chips: null,
  conversationId: "conv-1",
};

describe("Onboarding orchestrator — Task 10 config gate + sessionStorage", () => {
  // (a) flag OFF / config error → byte-compat auto-skip (Part 2 behavior).
  it("config flag OFF → isComplete auto-skips connect/reading to processing (Part-2 parity)", async () => {
    server.use(
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({
          success: true,
          data: { connectReadingEnabled: false, composioConnectEnabled: false },
        }),
      ),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: true, data: ISCOMPLETE_RESPONSE })),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: /Building your strategy/i })).toBeInTheDocument(),
    );
  });

  // (b) config UNDEFINED (pending) → HOLD, no advance.
  it("config pending → does NOT skip past connect (holds until config resolves)", async () => {
    server.use(
      // Never resolves → config stays undefined → the auto-skip effect must HOLD.
      http.get("/api/onboarding/config", () => new Promise(() => {})),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: true, data: ISCOMPLETE_RESPONSE })),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    // Give the onboarding POST + effects time to flush. With config pending,
    // isComplete moves us to screen="connect" but the connect render holds
    // (returns null) and the auto-skip effect bails on undefined — so processing
    // must NOT appear. (The conversation unmounts at screen="connect", so we
    // assert on the absence of processing, not the presence of "Got it.")
    await new Promise((r) => setTimeout(r, 80));
    expect(screen.queryByRole("heading", { level: 1, name: /Building your strategy/i })).not.toBeInTheDocument();
  });

  // (c) flag ON → real connect screen renders.
  it("config flag ON → isComplete shows the Connect screen", async () => {
    server.use(
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({
          success: true,
          data: { connectReadingEnabled: true, composioConnectEnabled: true },
        }),
      ),
      http.get("/api/workspaces/:ws/integrations/catalog", () =>
        HttpResponse.json({ success: true, data: { entries: [], total: 983 } }),
      ),
      http.get("/api/workspaces/:ws/github/installation", () =>
        HttpResponse.json({ success: true, data: null }),
      ),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: true, data: ISCOMPLETE_RESPONSE })),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    // The Connect heading is split across nodes ("Give Pace the tools" + a
    // gradient span "it works with."), so match the first (load-bearing) node.
    await waitFor(() =>
      expect(screen.getByText(/Give Pace the tools/i)).toBeInTheDocument(),
    );
  });

  // (c2) flag ON → Continue from Connect auto-advances THROUGH reading to
  // grounded generation with NO manual "Draft" click (item #3: the reading
  // SCREEN is replaced by the auto-advance interstitial; grounding still runs).
  it("flag ON → Connect Continue auto-advances through reading to generation (no manual click)", async () => {
    server.use(
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({ success: true, data: { connectReadingEnabled: true, composioConnectEnabled: true } }),
      ),
      http.get("/api/workspaces/:ws/integrations/catalog", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("connectedOnly") === "true") {
          // One connected tool → the "Continue with 1 tool" CTA renders.
          return HttpResponse.json({
            success: true,
            data: {
              entries: [
                { catalogKey: "notion", displayName: "Notion", category: "productivity", status: "supported_now", logoUrl: null, capabilityBlurb: "x", connected: true },
              ],
              total: 983,
            },
          });
        }
        return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
      }),
      http.get("/api/workspaces/:ws/github/installation", () => HttpResponse.json({ success: true, data: null })),
      http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: true, data: ISCOMPLETE_RESPONSE })),
      // Sampler completes immediately → the interstitial auto-advances.
      http.post("/api/onboarding/reading/start", () =>
        HttpResponse.json({ success: true, data: { state: "running", sources: [], totalDataPoints: 0, sourceCount: 1 } }),
      ),
      http.get("/api/onboarding/reading/status", () =>
        HttpResponse.json({ success: true, data: { state: "done", sources: [], totalDataPoints: 1, sourceCount: 1 } }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText(/Give Pace the tools/i)).toBeInTheDocument());
    // Wait for the connectedOnly query to resolve so the count CTA renders.
    const continueBtn = await screen.findByText(/Continue with 1 tool/i);
    fireEvent.click(continueBtn);
    // No "Draft my strategy" click — the interstitial auto-advances on sampler done.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /Building your strategy/i })).toBeInTheDocument());
  });

  // (d) sessionStorage round-trip + Date revival (the crash guard).
  it("rehydrates from sessionStorage with revived Date timestamps (no crash)", async () => {
    const blob = {
      messages: [
        {
          id: "welcome",
          role: "assistant",
          content: "hi",
          timestamp: new Date().toISOString(),
        },
      ],
      extractedState: COMPLETE_STATE,
      conversationId: "conv-1",
      chips: [],
      screen: "conversation",
    };
    sessionStorage.setItem("onboarding-session", JSON.stringify(blob));
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    // relativeTime(timestamp.getTime()) must not throw → the message renders.
    await waitFor(() => expect(screen.getByText("hi")).toBeInTheDocument());
  });

  describe("a saved interview and the account that started it", () => {
    // Shaped like the server's access token: only the payload is read.
    const tokenFor = (userId: string) => `x.${btoa(JSON.stringify({ userId, email: "a@b.test" }))}.y`;
    const savedBy = (owner: string) =>
      JSON.stringify({
        owner,
        messages: [{ id: "m1", role: "user", content: "Our churn doubled last quarter", timestamp: new Date().toISOString() }],
        extractedState: COMPLETE_STATE,
        conversationId: "conv-of-user-a",
        chips: [],
        screen: "conversation",
      });

    // fails_when=a second account in the same tab reads the first one's answers and cannot send
    it("is not restored for another account, which starts clean", async () => {
      sessionStorage.setItem("onboarding-session", savedBy("user-a"));
      localStorage.setItem("accessToken", tokenFor("user-b"));
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      await waitFor(() =>
        expect(screen.getByText(/what does your company actually do/i)).toBeInTheDocument(),
      );
      expect(screen.queryByText("Our churn doubled last quarter")).not.toBeInTheDocument();
      const now = JSON.parse(sessionStorage.getItem("onboarding-session")!);
      expect(now.owner).toBe("user-b");
      expect(now.conversationId).toBeNull();
      expect(JSON.stringify(now)).not.toContain("Our churn doubled");
    });

    it("is restored for the account that started it", async () => {
      sessionStorage.setItem("onboarding-session", savedBy("user-a"));
      localStorage.setItem("accessToken", tokenFor("user-a"));
      renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
      await waitFor(() => expect(screen.getByText("Our churn doubled last quarter")).toBeInTheDocument());
    });
  });

  it("discards a corrupt/NaN-timestamp blob and starts a fresh session", async () => {
    sessionStorage.setItem(
      "onboarding-session",
      JSON.stringify({
        messages: [
          { id: "x", role: "assistant", content: "hi", timestamp: "not-a-date" },
        ],
        screen: "conversation",
      }),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    // Fresh session = the welcome question shows, NOT the corrupt "hi".
    await waitFor(() =>
      expect(screen.getByText(/what does your company actually do/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText("hi")).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// C5: signal-engine flag branch on the reading screen (flag-off PARITY proof +
// flag-on renders SignalReadingFlow). The reading screen is reached via the
// flag-ON connect path (connectReadingEnabled true → Connect "Continue").
// ---------------------------------------------------------------------------

// Reusable handlers to drive the flow to the reading screen with one connected
// tool. The reading sampler is HUNG (never resolves "done") so the screen stays
// mounted long enough to assert which reading component rendered — without it,
// OnboardingReadingAuto would auto-advance to processing immediately.
const REACH_READING_HANDLERS = [
  http.get("/api/workspaces/:ws/integrations/catalog", ({ request }) => {
    const url = new URL(request.url);
    if (url.searchParams.get("connectedOnly") === "true") {
      return HttpResponse.json({
        success: true,
        data: {
          entries: [
            { catalogKey: "notion", displayName: "Notion", category: "productivity", status: "supported_now", logoUrl: null, capabilityBlurb: "x", connected: true },
          ],
          total: 983,
        },
      });
    }
    return HttpResponse.json({ success: true, data: { entries: [], total: 983 } });
  }),
  http.get("/api/workspaces/:ws/github/installation", () => HttpResponse.json({ success: true, data: null })),
  http.post("/api/pulse/onboarding", () => HttpResponse.json({ success: true, data: ISCOMPLETE_RESPONSE })),
  // Sampler stays running so the reading screen does NOT auto-advance.
  http.post("/api/onboarding/reading/start", () =>
    HttpResponse.json({ success: true, data: { state: "running", sources: [], totalDataPoints: 0, sourceCount: 1 } }),
  ),
  http.get("/api/onboarding/reading/status", () =>
    HttpResponse.json({ success: true, data: { state: "running", sources: [], totalDataPoints: 0, sourceCount: 1 } }),
  ),
  // Signal run stays running too (flag-on path mounts the signal poll).
  http.post("/api/onboarding/signals/start", () =>
    HttpResponse.json({ success: true, data: { status: "running", cards: [] } }),
  ),
  http.get("/api/onboarding/signals/status", () =>
    HttpResponse.json({ success: true, data: { status: "running", cards: [] } }),
  ),
];

describe("Onboarding orchestrator — C5 signal-engine reading branch", () => {
  beforeEach(() => {
    server.resetHandlers();
    capturedSetLocation = null;
    localStorage.setItem("accessToken", "test-token");
    sessionStorage.clear();
    server.use(http.get("/api/onboarding/draft", () => HttpResponse.json({ success: true, data: { draft: null } })));
  });

  // FLAG-OFF PARITY: signalEngineEnabled false + connectReadingEnabled true →
  // the reading screen renders OnboardingReadingAuto (NOT SignalReadingFlow).
  // OnboardingReadingAuto shows the source-count pill ("Reading 1 source ·
  // read-only"); SignalReadingFlow's interstitial shows "Reading your signals ·
  // read-only" instead — so the pill copy distinguishes the two.
  it("signal flag OFF → reading screen renders OnboardingReadingAuto (parity)", async () => {
    server.use(
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({ success: true, data: { connectReadingEnabled: true, composioConnectEnabled: true, signalEngineEnabled: false } }),
      ),
      ...REACH_READING_HANDLERS,
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText(/Give Pace the tools/i)).toBeInTheDocument());
    fireEvent.click(await screen.findByText(/Continue with 1 tool/i));
    // OnboardingReadingAuto's distinctive source-count pill.
    await waitFor(() => expect(screen.getByText(/Reading 1 source · read-only/i)).toBeInTheDocument());
    // SignalReadingFlow's interstitial pill copy must be ABSENT.
    expect(screen.queryByText(/Reading your signals · read-only/i)).not.toBeInTheDocument();
  });

  // FLAG-ON: signalEngineEnabled true + conversationId → SignalReadingFlow.
  it("signal flag ON → reading screen renders SignalReadingFlow (interstitial)", async () => {
    server.use(
      http.get("/api/onboarding/config", () =>
        HttpResponse.json({ success: true, data: { connectReadingEnabled: true, composioConnectEnabled: true, signalEngineEnabled: true } }),
      ),
      ...REACH_READING_HANDLERS,
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    answerQ1();
    await waitFor(() => expect(screen.getByText(/Give Pace the tools/i)).toBeInTheDocument());
    fireEvent.click(await screen.findByText(/Continue with 1 tool/i));
    // SignalReadingFlow's interstitial pill copy.
    await waitFor(() => expect(screen.getByText(/Reading your signals · read-only/i)).toBeInTheDocument());
    // OnboardingReadingAuto's source-count pill must be ABSENT.
    expect(screen.queryByText(/Reading 1 source · read-only/i)).not.toBeInTheDocument();
  });
});

describe("Onboarding orchestrator, sample data (self-hosted installs)", () => {
  const CONFIG_SELF_HOSTED = http.get("/api/onboarding/config", () =>
    HttpResponse.json({
      success: true,
      data: { connectReadingEnabled: false, composioConnectEnabled: false, signalEngineEnabled: false, sampleDataAvailable: true },
    }),
  );

  it("is not offered on Cloud, where the config carries no flag", async () => {
    let configServed = false;
    server.use(
      http.get("/api/onboarding/config", () => {
        configServed = true;
        return HttpResponse.json({
          success: true,
          data: { connectReadingEnabled: false, composioConnectEnabled: false, signalEngineEnabled: false },
        });
      }),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    await waitFor(() => expect(configServed).toBe(true));
    // The absence only means something once the loaded config has rendered.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Want to look around first?")).not.toBeInTheDocument();
  });

  it("posts with both auth headers, refreshes the user, then lands on the dashboard", async () => {
    let headers: Headers | null = null;
    server.use(
      CONFIG_SELF_HOSTED,
      http.post("/api/onboarding/sample-data", ({ request }) => {
        headers = request.headers;
        return HttpResponse.json({ success: true, data: { planId: "plan-9" } });
      }),
    );
    sessionStorage.setItem("onboarding-session", JSON.stringify({ messages: [], conversationId: null, chips: [], screen: "conversation" }));
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });

    fireEvent.click(await screen.findByRole("button", { name: "Start with sample data" }));

    await waitFor(() => expect(capturedSetLocation).toBe("/dashboard"));
    expect(headers!.get("authorization")).toBe("Bearer test-token");
    expect(headers!.get("x-workspace-id")).toBe("ws-1");
    expect(refreshUserMock).toHaveBeenCalled();
    expect(sessionStorage.getItem("onboarding-session")).toBeNull();
  });

  it("stays on the page and unlocks the button when the server fails", async () => {
    server.use(
      CONFIG_SELF_HOSTED,
      http.post("/api/onboarding/sample-data", () => HttpResponse.json({ error: "boom" }, { status: 500 })),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });

    fireEvent.click(await screen.findByRole("button", { name: "Start with sample data" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Start with sample data" })).toBeEnabled());
    expect(capturedSetLocation).toBeNull();
    expect(refreshUserMock).not.toHaveBeenCalled();
  });
});

describe("Onboarding for someone who did not create the workspace", () => {
  afterEach(() => {
    authWorkspace.role = "owner";
  });

  // fails_when=an editor who opens /onboarding gets the creator interview inside a workspace they joined
  it("sends a non-owner to the dashboard, with no creator interview", async () => {
    authWorkspace.role = "editor";
    const location = memoryLocation({ path: "/onboarding", record: true });
    renderWithProviders(
      <Router hook={location.hook}>
        <Onboarding />
      </Router>,
    );
    await waitFor(() => expect(location.history.at(-1)).toBe("/dashboard"));
    expect(screen.queryByLabelText("Message Pace")).toBeNull();
  });

  it("keeps the owner on the interview", async () => {
    const location = memoryLocation({ path: "/onboarding", record: true });
    renderWithProviders(
      <Router hook={location.hook}>
        <Onboarding />
      </Router>,
    );
    expect(await screen.findByLabelText("Message Pace")).toBeInTheDocument();
    expect(location.history).toEqual(["/onboarding"]);
  });

  // fails_when=a colleague who signed up cold never sees the way to ask their company's workspace
  it.runIf(isCloud)("shows the ask to join offer above the conversation", async () => {
    server.use(
      http.get("/api/join-requests/offer", () =>
        HttpResponse.json({ success: true, data: { state: "offer", domain: "acme.test", email: "test@acme.test" } }),
      ),
    );
    renderWithProviders(<Onboarding />, { initialPath: INTERVIEW });
    const offer = await screen.findByTestId("join-request-offer");
    expect(offer).toHaveTextContent("People at acme.test already work in a workspace here.");
    const composer = screen.getByLabelText("Message Pace");
    expect(offer.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Onboarding, where a new account starts", () => {
  const at = (path: string) => {
    const { hook, history } = memoryLocation({ path, record: true });
    renderWithProviders(
      <Router hook={hook}>
        <Onboarding />
      </Router>,
    );
    return history;
  };

  it("a self-hosted server sends a new account on to the quick start", async () => {
    server.use(selfHostedConfig({ aiConfigured: true }));
    const history = at("/onboarding");
    await waitFor(() => expect(history.at(-1)).toBe("/onboarding/goals"));
  });

  it("a self-hosted server keeps the interview when it is asked for", async () => {
    server.use(selfHostedConfig({ aiConfigured: true }));
    const history = at(INTERVIEW);
    expect(await screen.findByLabelText("Message Pace")).toBeInTheDocument();
    expect(history).toEqual([INTERVIEW]);
  });

  it("a self-hosted server keeps an interview that is under way", async () => {
    server.use(selfHostedConfig({ aiConfigured: true }));
    sessionStorage.setItem(
      "onboarding-session",
      JSON.stringify({
        messages: [
          { id: "welcome", role: "assistant", content: "Hi", timestamp: new Date().toISOString() },
          { id: "u1", role: "user", content: "B2B SaaS", timestamp: new Date().toISOString() },
        ],
        conversationId: "c-1",
      }),
    );
    const history = at("/onboarding");
    expect(await screen.findByLabelText("Message Pace")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(history).toEqual(["/onboarding"]);
  });

  it("Cloud opens on the interview", async () => {
    const history = at("/onboarding");
    expect(await screen.findByLabelText("Message Pace")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(history).toEqual(["/onboarding"]);
  });
});
