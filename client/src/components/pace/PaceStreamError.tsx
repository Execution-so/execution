import { Link } from "wouter";
import { commonCopy } from "@/lib/copy";

/**
 * A Pace turn that failed before any workflow started (the send was refused,
 * the budget ran out, the server has no AI key), so no checklist exists to
 * carry the error. The chat page and the widget both render it: without it the
 * failure is silent.
 *
 * `budget` offers Upgrade. `not_configured` offers nothing, since asking again
 * cannot work until a key is added. Everything else offers Retry when the
 * caller has one.
 */
export function PaceStreamError({
  error,
  onRetry,
}: {
  error: { message: string; stage?: string };
  onRetry?: () => void;
}) {
  const notConfigured = error.stage === "not_configured";
  return (
    <div className="alert-drift" role="alert">
      <p style={{ margin: 0 }}>{notConfigured ? commonCopy.pace.notConfigured : error.message}</p>
      {error.stage === "budget" ? (
        <Link href="/settings?section=billing" asChild>
          <a href="/settings?section=billing" className="btn btn-line btn-sm" style={{ marginTop: 8 }}>
            Upgrade
          </a>
        </Link>
      ) : !notConfigured && onRetry ? (
        <button type="button" className="btn btn-line btn-sm" style={{ marginTop: 8 }} onClick={onRetry}>
          {commonCopy.buttons.retry}
        </button>
      ) : null}
    </div>
  );
}
