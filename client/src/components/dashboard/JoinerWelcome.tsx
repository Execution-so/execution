import { useReducer } from "react";
import { Link } from "wouter";
import { useJoinerWelcome } from "@/hooks/use-joiner-welcome";
import { usePaceEnabled } from "@/hooks/use-pace-enabled";
import { AskPaceButton } from "@/components/pace/AskPaceButton";
import { KR_STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { momentumCopy } from "@/lib/copy/momentum";

const copy = momentumCopy.joined;

// "Not now", remembered for each workspace in this browser, as the setup
// checklist's "Skip for now" is.
export const joinerDismissedKey = (workspaceId: string) => `momentumJoinedDismissed:${workspaceId}`;

/**
 * Momentum's welcome for someone who joined a workspace somebody else made
 * (spec joiner-onboarding 3.A): their team and the Key Results they own.
 * Fixed copy over the values the server read from rows; no model call.
 */
export function JoinerWelcome({ workspaceId, firstName }: { workspaceId: string; firstName: string }) {
  const { data } = useJoinerWelcome(workspaceId);
  const paceEnabled = usePaceEnabled();
  // Read on each render, as MomentumPage reads the checklist's skip; writing re-renders.
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  if (!data?.show || window.localStorage.getItem(joinerDismissedKey(workspaceId)) === "1") return null;

  // A check-in takes an editor, so a viewer is pointed at Plans instead.
  const owned = data.role === "viewer" ? [] : data.keyResults;
  const count = data.role === "viewer" ? 0 : data.keyResultCount;
  const first = owned[0];
  const href = first ? `/plans/${first.planId}` : "/plans";
  const teamLine =
    data.teams.length === 0 ? null : data.invitedBy ? copy.addedBy(data.invitedBy, data.teams) : copy.onTeams(data.teams);

  return (
    <section data-testid="joiner-welcome" aria-labelledby="joiner-welcome-title" className="pacecard mb-6">
      <span className="stamp stamp-accent">{copy.stamp}</span>
      <h2 id="joiner-welcome-title" className="mt-3">
        {copy.heading(data.workspaceName, firstName)}
      </h2>
      {teamLine && <p className="mt-2">{teamLine}</p>}
      <p className="mt-2">{count === 0 ? copy.ownsNone : count === 1 ? copy.ownsOne : copy.ownsMany(count)}</p>
      {owned.length > 0 && (
        <ul className="mt-3">
          {owned.map((kr) => (
            <li key={kr.id} className="py-2 border-t border-(--rule) first:border-t-0">
              <p>{kr.title}</p>
              <p className="caption">{copy.row(kr.planName, KR_STATUS_LABELS[kr.status] ?? kr.status)}</p>
            </li>
          ))}
        </ul>
      )}
      {count > owned.length && <p className="caption mt-2">{copy.more(count - owned.length)}</p>}
      <div className="flex flex-wrap items-center gap-2 mt-4">
        <Link href={href} asChild>
          <a href={href} className="btn btn-ink btn-sm">
            {first ? copy.openPlan(first.planName) : copy.openPlans}
          </a>
        </Link>
        {paceEnabled && <AskPaceButton surface="momentum" workspaceId={workspaceId} />}
        <button
          type="button"
          className="btn btn-line btn-sm"
          onClick={() => {
            window.localStorage.setItem(joinerDismissedKey(workspaceId), "1");
            rerender();
          }}
        >
          {copy.notNow}
        </button>
      </div>
    </section>
  );
}
