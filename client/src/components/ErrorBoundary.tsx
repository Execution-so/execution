import { Component, type ErrorInfo, type ReactNode } from "react";
import posthog from "posthog-js";
import * as Sentry from "@sentry/react";
import { BRAND } from "@shared/brand";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  willReload: boolean;
}

const STALE_CHUNK_RELOAD_KEY = "gv:chunk-reload-attempted";

// Errors thrown when a dynamic import / module preload fails because the
// content-hashed chunk was replaced by a newer deploy. Safari, Chrome, and
// Firefox each phrase it slightly differently.
export function isStaleChunkError(error: Error | null | undefined): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  const name = error.name ?? "";
  return (
    name === "ChunkLoadError" ||
    /Importing a module script failed/i.test(message) ||
    /Failed to fetch dynamically imported module/i.test(message) ||
    /error loading dynamically imported module/i.test(message) ||
    /Unable to preload CSS/i.test(message)
  );
}

function hasAttemptedStaleChunkReload(): boolean {
  try {
    return sessionStorage.getItem(STALE_CHUNK_RELOAD_KEY) === "1";
  } catch {
    // sessionStorage unavailable (Safari private mode, embedded webview, etc.)
    // pretend we already tried so we fall through to the visible error UI
    // instead of risking an undetectable loop.
    return true;
  }
}

function markStaleChunkReloadAttempted(): void {
  try {
    sessionStorage.setItem(STALE_CHUNK_RELOAD_KEY, "1");
  } catch {
    // Swallow - see above.
  }
}

// React's error-boundary API (getDerivedStateFromError + componentDidCatch)
// has no functional/hooks equivalent, so this must be a class component.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null, willReload: false };

  // Pure. React may invoke this twice in dev/strict mode, so the side effect
  // (sessionStorage + reload) lives in componentDidCatch.
  static getDerivedStateFromError(error: Error): State {
    const willReload =
      isStaleChunkError(error) && !hasAttemptedStaleChunkReload();
    return { hasError: true, error, willReload };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const staleChunk = isStaleChunkError(error);
    try {
      posthog.capture("client_error_caught", {
        message: error.message,
        stack: error.stack,
        componentStack: info.componentStack,
        url: typeof window !== "undefined" ? window.location.pathname : null,
        staleChunk,
        autoReloaded: this.state.willReload,
      });
    } catch {
      // Logging must never break the fallback render.
    }
    try {
      Sentry.captureException(error, {
        contexts: {
          react: { componentStack: info.componentStack ?? undefined },
        },
        tags: {
          source: "react_error_boundary",
          stale_chunk: staleChunk ? "true" : "false",
          auto_reloaded: this.state.willReload ? "true" : "false",
        },
      });
    } catch {
      // Same: logging must never break the fallback render.
    }
    if (typeof console !== "undefined" && console.error) {
      console.error("[ErrorBoundary]", error, info);
    }
    if (this.state.willReload) {
      markStaleChunkReloadAttempted();
      window.location.reload();
    }
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    window.location.assign("/");
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    if (this.state.willReload) {
      // Stale-chunk recovery: page is about to reload. Render a quiet
      // placeholder so the user sees a brief refresh rather than a crash.
      return (
        <div
          className="min-h-screen flex items-center justify-center bg-background text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-3 text-sm">
            <span className="inline-block w-3 h-3 rounded-full border-2 border-border border-t-foreground/80 animate-spin" />
            <span>Refreshing…</span>
          </div>
        </div>
      );
    }

    const isDev = import.meta.env.DEV;
    const message = this.state.error?.message ?? "Unknown error";

    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground p-6">
        <div className="max-w-md w-full text-center">
          <div className="mx-auto mb-6 w-12 h-12 rounded-full bg-(--drift-tint) border border-(--drift-rule) flex items-center justify-center">
            <span className="text-(--drift) text-xl font-semibold">!</span>
          </div>
          <h1 className="text-xl font-semibold mb-2">Something broke on this page.</h1>
          <p className="text-sm text-muted-foreground mb-6">
            We've logged the error. Try reloading. If it keeps happening,{" "}
            <a
              href={`mailto:${BRAND.supportEmail}`}
              className="text-primary underline hover:text-primary/80"
            >
              email support
            </a>
            .
          </p>
          <div className="flex gap-3 justify-center">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium transition-colors"
            >
              Reload page
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="px-4 py-2 rounded-lg border border-border hover:bg-muted text-muted-foreground text-sm font-medium transition-colors"
            >
              Back to home
            </button>
          </div>

          {isDev && (
            <details className="mt-6 text-left">
              <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground">
                Error details (dev only)
              </summary>
              <pre className="mt-2 p-3 rounded bg-foreground/5 border border-border text-xs text-(--drift) overflow-auto whitespace-pre-wrap break-all">
                {message}
                {this.state.error?.stack ? "\n\n" + this.state.error.stack : ""}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}
