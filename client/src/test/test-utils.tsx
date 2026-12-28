import { ReactElement, ReactNode } from "react";
import { render, RenderOptions } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { AuthProvider } from "@/context/AuthContext";
import { editionRoutes } from "@/edition-shell";

interface ProviderOptions {
  initialPath?: string;
  withAuth?: boolean;
  queryClient?: QueryClient;
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

function createWrapper({ initialPath = "/", withAuth = false, queryClient }: ProviderOptions) {
  const client = queryClient ?? makeQueryClient();
  const { hook, searchHook } = memoryLocation({ path: initialPath });

  return function Wrapper({ children }: { children: ReactNode }) {
    const inner = withAuth ? <AuthProvider>{children}</AuthProvider> : <>{children}</>;
    return (
      <QueryClientProvider client={client}>
        <Router hook={hook} searchHook={searchHook}>{inner}</Router>
      </QueryClientProvider>
    );
  };
}

export function renderWithProviders(
  ui: ReactElement,
  options: ProviderOptions & Omit<RenderOptions, "wrapper"> = {},
) {
  const { initialPath, withAuth, queryClient, ...rtlOptions } = options;
  return render(ui, {
    wrapper: createWrapper({ initialPath, withAuth, queryClient }),
    ...rtlOptions,
  });
}

export * from "@testing-library/react";

/**
 * True in the private repo, false in the public copy (whose `@/edition-shell` is the
 * public seam). Gate tests that assert Cloud-only behavior with
 * `it.runIf(isCloud)` so the public copy's suite passes on its own.
 */
export const isCloud = editionRoutes !== null;
