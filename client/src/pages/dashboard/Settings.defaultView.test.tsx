import { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { http, HttpResponse, delay } from "msw";
import { server } from "@/test/msw-server";
import { isCloud } from "@/test/test-utils";

// ---------------------------------------------------------------------------
// Mocks: heavy dependencies that aren't relevant to the DefaultView wiring.
// ---------------------------------------------------------------------------

// Replace Radix Select with a native <select> so JSDOM can drive it reliably.
vi.mock("@/components/ui/select", () => {
  const React = require("react") as typeof import("react");
  type SelectCtx = {
    value: string;
    onValueChange?: (v: string) => void;
    disabled?: boolean;
    triggerProps: Record<string, unknown> | null;
    setTriggerProps: (p: Record<string, unknown> | null) => void;
    options: { value: string; label: ReactNode }[];
    setOptions: React.Dispatch<
      React.SetStateAction<{ value: string; label: ReactNode }[]>
    >;
  };
  const Ctx = React.createContext<SelectCtx | null>(null);

  const Select = ({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value: string;
    onValueChange?: (v: string) => void;
    disabled?: boolean;
    children?: ReactNode;
  }) => {
    const [triggerProps, setTriggerProps] = React.useState<
      Record<string, unknown> | null
    >(null);
    const [options, setOptions] = React.useState<
      { value: string; label: ReactNode }[]
    >([]);

    return (
      <Ctx.Provider
        value={{
          value,
          onValueChange,
          disabled,
          triggerProps,
          setTriggerProps,
          options,
          setOptions,
        }}
      >
        {children}
        <NativeSelect />
      </Ctx.Provider>
    );
  };

  const NativeSelect = () => {
    const ctx = React.useContext(Ctx);
    if (!ctx) return null;
    const { value, onValueChange, disabled, triggerProps, options } = ctx;
    return (
      <select
        value={value}
        disabled={disabled || undefined}
        aria-busy={Boolean((triggerProps as { ["aria-busy"]?: boolean } | null)?.["aria-busy"])}
        aria-label={
          (triggerProps as { ["aria-label"]?: string } | null)?.["aria-label"]
        }
        data-testid={
          (triggerProps as { ["data-testid"]?: string } | null)?.["data-testid"]
        }
        onChange={(e) => onValueChange?.(e.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {typeof opt.label === "string" ? opt.label : opt.value}
          </option>
        ))}
      </select>
    );
  };

  const SelectTrigger = ({
    children,
    ...rest
  }: { children?: ReactNode } & Record<string, unknown>) => {
    const ctx = React.useContext(Ctx);
    // Update only when serialized props change — avoids infinite update loops.
    const serialized = JSON.stringify(rest);
    React.useEffect(() => {
      ctx?.setTriggerProps(rest);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serialized]);
    return <>{children}</>;
  };

  const SelectValue = () => null;
  const SelectContent = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const SelectItem = ({
    value,
    children,
  }: {
    value: string;
    children?: ReactNode;
  }) => {
    const ctx = React.useContext(Ctx);
    React.useEffect(() => {
      ctx?.setOptions((prev) => {
        if (prev.some((o) => o.value === value)) return prev;
        return [...prev, { value, label: children }];
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  };

  return { Select, SelectTrigger, SelectValue, SelectContent, SelectItem };
});

// AppLayout passes children straight through; we don't need the full chrome.
vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePace: () => ({ openChat: vi.fn() }),
}));

// Heavy settings sub-pages: stub them out so we don't need to wire their data.
vi.mock("@/components/settings/BillingSettings", () => ({
  BillingSettings: () => null,
}));
vi.mock("@/components/settings/AuditLogSettings", () => ({
  AuditLogSettings: () => null,
}));
vi.mock("@/components/settings/AIUsageSettings", () => ({
  AIUsageSettings: () => null,
}));
vi.mock("@/components/settings/ApiKeysSettings", () => ({
  ApiKeysSettings: () => null,
}));
vi.mock("@/components/settings/SlackBotSettings", () => ({
  SlackBotSettings: () => null,
}));

// Workspace/team API hooks: not used for the DefaultView path.
vi.mock("@/hooks/use-api", () => ({
  useWorkspaceMembers: () => ({ data: { members: [] }, isLoading: false, isError: false }),
  useWorkspaceInvitations: () => ({ data: { invitations: [] } }),
  useInviteMember: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
  useTeams: () => ({ data: { teams: [] }, isLoading: false }),
  useCreateTeam: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteTeam: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTeamMembers: () => ({ data: { members: [] }, isLoading: false }),
  useAddTeamMember: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTeamMemberRole: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveTeamMember: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

// Auth context — provide just enough to render Settings.
const refreshUserMock = vi.fn().mockResolvedValue(undefined);
const userRef: { current: Record<string, unknown> } = {
  current: {
    id: "u1",
    email: "test@example.com",
    fullName: "Test User",
    jobTitle: null,
    avatarUrl: null,
    status: "active",
    emailVerified: true,
    isSystemAdmin: false,
    density: "comfortable",
    tourCompletedAt: null,
    defaultView: null,
    timezone: null,
    lastVisitDismissedAt: null,
    dashboardDefault: "strategy",
    dashboardAttentionSlots: null,
  },
};

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: userRef.current,
    currentWorkspace: { id: "ws1", name: "Acme", slug: "acme", role: "owner" },
    accessToken: "test-token",
    refreshUser: refreshUserMock,
  }),
  AuthProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

// Sonner toast — capture calls.
const toastErrorMock = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => toastErrorMock(...args),
    success: vi.fn(),
  },
}));

// PostHog — no-op.
vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

// Now import Settings AFTER all mocks are declared.
import Settings from "./Settings";

function renderSettings() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const { hook } = memoryLocation({ path: "/settings" });
  return render(
    <QueryClientProvider client={qc}>
      <Router hook={hook}>
        <Settings />
      </Router>
    </QueryClientProvider>,
  );
}

describe("Settings — Default view select", () => {
  beforeEach(() => {
    refreshUserMock.mockClear();
    toastErrorMock.mockClear();
    localStorage.setItem("accessToken", "test-token");
    // Reset user back to baseline between tests.
    userRef.current = {
      ...userRef.current,
      dashboardDefault: "strategy",
    };
  });

  it("gives the Time zone select an accessible name (a11y audit 2026-09-08)", async () => {
    renderSettings();
    expect(await screen.findByLabelText(/time zone/i)).toBeInTheDocument();
  });

  it("writes 'team' to dashboardDefault when user picks Team Dashboard", async () => {
    const patch = vi.fn();
    server.use(
      http.patch("/api/auth/me", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patch(body);
        return HttpResponse.json({ success: true, data: {
          user: { id: "u1", dashboardDefault: "team" },
        } });
      }),
    );

    renderSettings();

    const select = (await screen.findByLabelText(
      /default view/i,
    )) as HTMLSelectElement;
    expect(select.value).toBe("strategy");

    await act(async () => {
      fireEvent.change(select, { target: { value: "team" } });
    });

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith({ dashboardDefault: "team" }),
    );
    await waitFor(() => expect(refreshUserMock).toHaveBeenCalled());
  });

  it("disables the Select while the mutation is pending", async () => {
    server.use(
      http.patch("/api/auth/me", async () => {
        await delay(50);
        return HttpResponse.json({ success: true, data: {
          user: { id: "u1", dashboardDefault: "team" },
        } });
      }),
    );

    renderSettings();

    const select = (await screen.findByLabelText(
      /default view/i,
    )) as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(select, { target: { value: "team" } });
    });

    // While pending, the underlying control should advertise busy + disabled.
    await waitFor(() => {
      const live = screen.getByLabelText(/default view/i) as HTMLSelectElement;
      expect(live).toBeDisabled();
      expect(live.getAttribute("aria-busy")).toBe("true");
    });
  });

  it("shows a sonner toast and resyncs when the PATCH fails", async () => {
    server.use(
      http.patch("/api/auth/me", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
    );

    renderSettings();

    const select = (await screen.findByLabelText(
      /default view/i,
    )) as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(select, { target: { value: "team" } });
    });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        expect.stringMatching(/couldn't save/i),
      );
    });
    // refreshUser is called in onError to resync from server-truth so the
    // Select snaps back to the prior value.
    await waitFor(() => expect(refreshUserMock).toHaveBeenCalled());
  });
});

// ── C-1b backlog: Reset dismissed hints ──

describe("Settings — Reset dismissed hints", () => {
  beforeEach(() => {
    refreshUserMock.mockClear();
    toastErrorMock.mockClear();
    localStorage.setItem("accessToken", "test-token");
    userRef.current = {
      ...userRef.current,
      dashboardDefault: "strategy",
      lastVisitDismissedAt: "2026-01-01T00:00:00Z",
      notificationsNudgeDismissedAt: "2026-01-01T00:00:00Z",
    };
  });

  it("clicking the button PATCHes flat-prefs and feature-flags to reset dismissals", async () => {
    const flatPatchBodies: Record<string, unknown>[] = [];
    const featurePatchBodies: Record<string, unknown>[] = [];
    server.use(
      http.patch("/api/users/me/preferences", async ({ request }) => {
        flatPatchBodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ success: true, data: { user: { id: "u1" } } });
      }),
      http.patch("/api/users/me/preferences/feature-flags", async ({ request }) => {
        featurePatchBodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ success: true, data: {} });
      }),
    );

    renderSettings();

    const button = await screen.findByTestId("pref-reset-hints");
    await act(async () => {
      fireEvent.click(button);
    });

    // Flat PATCH covers both lastVisitDismissedAt + notificationsNudgeDismissedAt
    // (each setPref call results in its own PATCH). Order isn't guaranteed
    // because they fire from Promise.all.
    await waitFor(() => {
      expect(flatPatchBodies.length).toBeGreaterThanOrEqual(2);
    });
    const allFlatKeys = flatPatchBodies.flatMap((b) => Object.keys(b));
    expect(allFlatKeys).toContain("lastVisitDismissedAt");
    expect(allFlatKeys).toContain("notificationsNudgeDismissedAt");
    // Both should reset to null per the handler contract.
    expect(
      flatPatchBodies.every((b) => Object.values(b).every((v) => v === null)),
    ).toBe(true);

    // Feature-flags PATCH resets the C-2c right-click hint and turns Pace's
    // where we left off card back on.
    await waitFor(() => {
      expect(featurePatchBodies).toContainEqual({ roadmapRightClickHintSeen: false, paceWhereWereWeOff: false });
    });
  });
});

// protects=the audit log is a paid view, so the free edition's Settings has no section for it;
// fails_when=the section is listed where the edition ships no audit log (a dead entry), or dropped where it does.
describe("Settings, the audit log section", () => {
  it("is listed for an admin only where the edition ships the audit log", () => {
    renderSettings();
    expect(screen.getAllByText("AI usage").length).toBeGreaterThan(0);
    expect(screen.queryAllByText("Audit log").length > 0).toBe(isCloud);
  });
});
