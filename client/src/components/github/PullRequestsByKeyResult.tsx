/**
 * Pull requests by Key Result: the workspace's recent pull requests, grouped
 * under the Key Results they serve. New ones wait at the top to be placed. A
 * person places one with the select on its row, saved at once. Pace can
 * propose places for the new ones: that proposal is held here as a preview and
 * reaches the server only when the person saves it.
 *
 * Renders nothing until GitHub is connected, so the page it sits on keeps its
 * own "connect GitHub" prompt.
 */

import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import type { PullRequestItem, PullRequestKeyResult } from "@shared/github-pull-requests";
import { commitMappingsCopy } from "@/lib/copy/commitMappings";
import { usePullRequests, usePullRequestSorting, usePullRequestSync } from "@/hooks/use-github-app";
import { ShareReport } from "./ShareReport";

const copy = commitMappingsCopy.pullRequests;
const NONE = "none";

interface Row {
  pr: PullRequestItem;
  /** The Key Result Pace proposes for it, not saved yet. */
  proposedKeyResultId?: string;
}

export function PullRequestsByKeyResult({ heading = copy.heading }: { heading?: string }) {
  const list = usePullRequests();
  const data = list.data;
  const sync = usePullRequestSync(data?.connected === true);
  const { assign, suggest } = usePullRequestSorting();
  // Pace's proposal: pull request id to Key Result id, and how many it was shown.
  const [preview, setPreview] = useState<{ places: Record<string, string>; asked: number; unread: number } | null>(null);

  if (list.isError) {
    return (
      <div className="alert-drift mb-4" role="alert">
        {copy.loadFailed}
      </div>
    );
  }
  if (!data?.connected) return null;

  const keyResultById = new Map(data.keyResults.map((kr) => [kr.id, kr]));
  const fresh: Row[] = [];
  const setAside: Row[] = [];
  const byKeyResult = new Map<string, Row[]>();
  for (const pr of data.pullRequests) {
    const isNew = !pr.sorted;
    const proposed = isNew ? preview?.places[pr.id] : undefined;
    const proposedKeyResultId = proposed && keyResultById.has(proposed) ? proposed : undefined;
    const keyResultId = proposedKeyResultId ?? pr.keyResultId;
    if (keyResultId && keyResultById.has(keyResultId)) {
      byKeyResult.set(keyResultId, [...(byKeyResult.get(keyResultId) ?? []), { pr, proposedKeyResultId }]);
    } else if (isNew) {
      fresh.push({ pr });
    } else {
      setAside.push({ pr });
    }
  }
  const proposedRows = Array.from(byKeyResult.values())
    .flat()
    .filter((row) => row.proposedKeyResultId !== undefined);
  const hasNew = fresh.length > 0 || proposedRows.length > 0;

  const place = (pullRequestId: string, keyResultId: string | null) => {
    // A person's own choice replaces whatever Pace proposed for that row.
    setPreview((current) => {
      if (!current || !(pullRequestId in current.places)) return current;
      const { [pullRequestId]: _dropped, ...rest } = current.places;
      return { ...current, places: rest };
    });
    assign.mutate([{ pullRequestId, keyResultId }], {
      onError: () => toast.error(copy.saveFailed),
    });
  };

  const askPace = () => {
    suggest.mutate(undefined, {
      onSuccess: (result) => {
        if (result.suggestions.length === 0) {
          toast(copy.nothingProposed(result.asked));
          return;
        }
        setPreview({
          asked: result.asked,
          unread: result.unread,
          places: Object.fromEntries(result.suggestions.map((s) => [s.pullRequestId, s.keyResultId])),
        });
      },
      onError: () => toast.error(copy.askFailed),
    });
  };

  const savePreview = () => {
    assign.mutate(
      proposedRows.map((row) => ({ pullRequestId: row.pr.id, keyResultId: row.proposedKeyResultId! })),
      {
        onSuccess: (result) => {
          setPreview(null);
          toast.success(copy.saved(result.updated));
        },
        onError: () => toast.error(copy.saveFailed),
      },
    );
  };

  const rowProps = { keyResults: data.keyResults, canSort: data.canSort, disabled: assign.isPending, onPlace: place };

  return (
    <section aria-labelledby="pull-requests-heading" className="mb-8" data-testid="pull-requests-by-key-result">
      <div className="rulehead">
        <h2 id="pull-requests-heading">{heading}</h2>
        <div className="actions">
          {data.canSort && data.aiConfigured && fresh.length > 0 && (
            <button
              type="button"
              className="btn btn-line btn-sm"
              onClick={askPace}
              disabled={suggest.isPending}
              aria-busy={suggest.isPending}
            >
              {suggest.isPending ? copy.askingPace : copy.askPace}
            </button>
          )}
          {/* Sharing follows sorting: editors and above, and only a list with something on it. */}
          {data.canSort && data.pullRequests.length > 0 && <ShareReport />}
          <button
            type="button"
            className="btn btn-line btn-sm"
            onClick={() => sync.refetch()}
            disabled={sync.isFetching}
            aria-busy={sync.isFetching}
          >
            {sync.isFetching ? copy.refreshing : copy.refresh}
          </button>
        </div>
      </div>

      <p className="caption">
        {copy.window(data.windowDays)} {copy.count(data.pullRequests.length, data.total)}
      </p>

      {sync.isError && (
        <div className="alert-drift mt-3" role="alert">
          {copy.syncFailed}
        </div>
      )}

      {data.pullRequests.length === 0 && <p className="mt-3 text-(--ink-2)">{copy.empty(data.windowDays)}</p>}

      {data.pullRequests.length > 0 && data.keyResults.length === 0 && (
        <p className="mt-3 text-(--ink-2)">
          {copy.noKeyResults.text}{" "}
          <Link href={copy.noKeyResults.href}>{copy.noKeyResults.link}</Link>
        </p>
      )}

      {data.canSort && !data.aiConfigured && hasNew && <p className="mt-3 text-(--ink-2)">{copy.noAiKey}</p>}

      {proposedRows.length > 0 && preview && (
        <div className="pacecard mt-4" data-testid="pull-requests-preview">
          <div className="eyebrow">{copy.preview.eyebrow}</div>
          <p className="mt-2">{copy.preview.text(proposedRows.length, preview.asked, preview.unread)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-accent btn-sm"
              onClick={savePreview}
              disabled={assign.isPending}
              aria-busy={assign.isPending}
            >
              {copy.preview.save}
            </button>
            <button type="button" className="btn btn-line btn-sm" onClick={() => setPreview(null)}>
              {copy.preview.discard}
            </button>
          </div>
        </div>
      )}

      {fresh.length > 0 && <Group title={copy.groups.new} hint={copy.groups.newHint} rows={fresh} {...rowProps} />}
      {data.keyResults
        .filter((kr) => byKeyResult.has(kr.id))
        .map((kr) => (
          <Group key={kr.id} title={kr.title} hint={kr.planName} rows={byKeyResult.get(kr.id)!} {...rowProps} />
        ))}
      {setAside.length > 0 && <Group title={copy.groups.none} rows={setAside} {...rowProps} />}
    </section>
  );
}

interface RowProps {
  keyResults: PullRequestKeyResult[];
  canSort: boolean;
  disabled: boolean;
  onPlace: (pullRequestId: string, keyResultId: string | null) => void;
}

function Group({ title, hint, rows, ...rowProps }: { title: string; hint?: string; rows: Row[] } & RowProps) {
  return (
    <section aria-label={title} className="mt-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3>{title}</h3>
        <span className="caption">{hint ? `${hint} · ${rows.length}` : rows.length}</span>
      </div>
      <ul className="card mt-2 overflow-hidden">
        {rows.map((row) => (
          <PullRequestRow key={row.pr.id} row={row} {...rowProps} />
        ))}
      </ul>
    </section>
  );
}

function PullRequestRow({ row, keyResults, canSort, disabled, onPlace }: { row: Row } & RowProps) {
  const { pr, proposedKeyResultId } = row;
  const selectId = `pull-request-key-result-${pr.id}`;
  const value = proposedKeyResultId ?? pr.keyResultId ?? (pr.sorted ? NONE : "");
  // The select groups Key Results by plan, in the order the server sent them.
  const plans: Array<{ id: string; name: string; keyResults: PullRequestKeyResult[] }> = [];
  for (const kr of keyResults) {
    const last = plans[plans.length - 1];
    if (last && last.id === kr.planId) last.keyResults.push(kr);
    else plans.push({ id: kr.planId, name: kr.planName, keyResults: [kr] });
  }
  const meta = [`${pr.repo} #${pr.number}`, pr.authorLogin, pr.headBranch].filter(Boolean).join(" · ");

  return (
    <li className="row flex-wrap items-end first:border-t-0" data-testid="pull-request-row">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`stamp ${pr.state === "merged" ? "stamp-steady" : "stamp-quiet"}`}>
            {copy.state[pr.state]}
          </span>
          {proposedKeyResultId && <span className="stamp stamp-accent">{copy.proposed}</span>}
        </div>
        <a
          href={`https://github.com/${pr.repo}/pull/${pr.number}`}
          target="_blank"
          rel="noreferrer"
          className="mt-2 block break-words"
        >
          {pr.title}
        </a>
        <div className="caption mt-1 break-words">{meta}</div>
      </div>
      {canSort && (
        <div className="field w-64 max-w-full">
          <label htmlFor={selectId} className="label">
            {copy.select.label}
          </label>
          <select
            id={selectId}
            className="input"
            value={value}
            disabled={disabled}
            onChange={(e) => onPlace(pr.id, e.target.value === NONE ? null : e.target.value)}
          >
            {value === "" && (
              <option value="" disabled>
                {copy.select.choose}
              </option>
            )}
            <option value={NONE}>{copy.select.none}</option>
            {plans.map((plan) => (
              <optgroup key={plan.id} label={plan.name}>
                {plan.keyResults.map((kr) => (
                  <option key={kr.id} value={kr.id}>
                    {kr.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
    </li>
  );
}
