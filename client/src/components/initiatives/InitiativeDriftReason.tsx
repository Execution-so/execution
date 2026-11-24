/**
 * One line under a drifting initiative's title that says why: its finding's
 * claim, from the findings the list already loaded, so a row makes no request
 * of its own.
 */
export function InitiativeDriftReason({ claim }: { claim: string }) {
  return (
    <div data-testid="initiative-drift-reason" className="caption mt-1.5 flex min-w-0">
      {/* Cut to one line on screen; the title carries the whole claim. */}
      <span className="truncate" title={claim}>
        {claim}
      </span>
    </div>
  );
}
