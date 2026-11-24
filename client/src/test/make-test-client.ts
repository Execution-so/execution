import { QueryClient, type QueryFunction } from "@tanstack/react-query";

/**
 * URL-from-queryKey convention: tests use the React Query cache key as the
 * fetch URL (e.g. `["/api/users/me"]` → `GET /api/users/me`). MSW handlers
 * intercept; if no handler matches, the test will surface the unmocked URL
 * via the thrown error message.
 */
const defaultQueryFn: QueryFunction = async ({ queryKey }) => {
  const url = queryKey.join("/");
  const res = await fetch(url as string, { credentials: "include" });
  if (!res.ok) throw new Error(`Failed: ${res.status}`);
  return res.json();
};

/**
 * Per-test QueryClient with retries disabled, gcTime=0, and the default
 * queryFn above. Seeds renderWithProviders with a fresh client per test:
 *
 *   render(<Component />, { queryClient: makeTestClient() })
 *
 * Hoisted into Task 5 of the C closure pass (was duplicated verbatim across
 * TeamsPanel / TeamMembersPanel / NotificationsPanel /
 * IntegrationsConnectionSummary / CommandPalette / PaceInsightsPage /
 * StrategyRooms tests).
 */
export function makeTestClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, queryFn: defaultQueryFn },
      mutations: { retry: false },
    },
  });
}
