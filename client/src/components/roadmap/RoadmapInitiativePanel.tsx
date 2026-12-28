import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { initiativeStatusEnum } from "@shared/schema";
import { peopleOnly, useInitiative, useTeams, useWorkspaceKeyResults, useWorkspaceMembers } from "@/hooks/use-api";
import { useAssignableTeams } from "@/hooks/use-assignable-teams";
import { isRefusalStatus, isRefused, type InitiativeSaveQueue } from "@/hooks/use-initiative-save-queue";
import { RoadmapSidePanel, PANEL_TEXT } from "@/components/roadmap/RoadmapSidePanel";
import { STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { STAMP_TONE } from "@/components/roadmap/RoadmapInitiativeBar";
import type { CreatePrefill } from "@/components/roadmap/row-actions";
import { SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";
import { isInitiativeSyncLocked, syncLockedSource } from "@/lib/sync-locked";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { initiativeDetailCopy } from "@/lib/copy/initiativeDetail";
import { cn } from "@/lib/utils";
import { datesError, day, fullDate, progressError, titleError } from "./initiative-panel/checks";
import { Failed, FieldError, Placeholder, ReadOnlyField, Section, SelectField } from "./initiative-panel/parts";
import { ReviewButton } from "./RoadmapReview";
import { DependenciesSection } from "./initiative-panel/DependenciesSection";
import { CreateInitiativeForm } from "./initiative-panel/CreateInitiativeForm";

const copy = roadmapCopy.panel;
const F = copy.fields;

export type RoadmapInitiativePanelProps = {
  open: boolean;
  workspaceId: string;
  teamId: string | null;
  canEdit: boolean;
  mode: { kind: "view"; initiativeId: string } | { kind: "create"; prefill: CreatePrefill; rowTitle: string; nonce?: number };
  onClose: () => void;
  onCreated: (initiative: { id: string; status: string; teamId: string; ownerId: string; planId: string | null }) => void;
  onGone: () => void;
  /** Not shown by the roadmap's filters (DS8); the page computes it with isShownInView. */
  hidden: boolean;
  onEditFilters: () => void;
  /** Owned by the page so saves outlive the panel (E1). */
  saveQueue: InitiativeSaveQueue;
  /** Create mode: true while the form has typed values, so the page can ask before it switches (DS6). */
  onDirtyChange?: (dirty: boolean) => void;
};

/** The roadmap's right side panel for one initiative (DS1), or a new one (DS2). */
export function RoadmapInitiativePanel(props: RoadmapInitiativePanelProps) {
  const { mode } = props;
  if (mode.kind === "create") {
    // Another row's "+" starts a fresh form with that row's defaults; a new nonce (after Discard) does too (F1).
    return <CreateInitiativeForm key={`${mode.nonce ?? 0}:${mode.rowTitle}:${JSON.stringify(mode.prefill)}`} {...props} prefill={mode.prefill} rowTitle={mode.rowTitle} />;
  }
  // A switch to another initiative remounts the view, so its exit flush goes to the old id (DS6).
  return <InitiativeView key={mode.initiativeId} {...props} initiativeId={mode.initiativeId} />;
}

type Drafts = { title?: string; startDate?: string; endDate?: string; progress?: string };
type ErrorKey = "title" | "start" | "end" | "progress";

const pct = (v: string | null | undefined) => (v == null || v === "" ? "" : String(Math.round(Number(v))));
const noop = () => {};

function InitiativeView({ open, workspaceId, canEdit, onClose, onGone, hidden, onEditFilters, saveQueue, initiativeId: id }: RoadmapInitiativePanelProps & { initiativeId: string }) {
  const query = useInitiative(workspaceId, id);
  const krs = useWorkspaceKeyResults(workspaceId);
  const members = useWorkspaceMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const { teams: assignable } = useAssignableTeams();
  const i = query.data?.initiative;

  const server: Record<string, string> = i
    ? {
        title: i.title,
        status: i.status,
        startDate: day(i.startDate),
        endDate: day(i.endDate),
        progressPercentage: pct(i.progressPercentage),
        ownerId: i.ownerId,
        teamId: i.teamId,
        keyResultId: query.data?.kr?.id ?? "",
      }
    : {};

  // Typed, not yet committed (refs: the exit flush reads them after React stops rendering, pitfall 20).
  const drafts = useRef<Drafts>({});
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const setDraft = (k: keyof Drafts, v: string | undefined) => {
    drafts.current = { ...drafts.current, [k]: v };
    rerender();
  };
  // Committed values the server has not confirmed: they stay on screen, also after a failure.
  const [sent, setSent] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Partial<Record<ErrorKey, string>>>({});
  const [announce, setAnnounce] = useState<string | null>(null);
  const state = saveQueue.stateOf(id);
  const shown = (k: string) => String(sent[k] ?? server[k] ?? "");

  // Once nothing is in flight, a value the server echoes is settled (also after an unretried failure).
  useEffect(() => {
    if (state === "saving") return;
    setSent((s) => {
      const left = Object.fromEntries(Object.entries(s).filter(([k, v]) => String(v) !== server[k]));
      return Object.keys(left).length === Object.keys(s).length ? s : left;
    });
  }, [state, query.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (body: Record<string, unknown>) => {
    setAnnounce(null);
    setSent((s) => ({ ...s, ...body }));
    // Drop the keys this save settled, unless a newer value replaced them meanwhile (F3).
    const settle = (keys: string[]) =>
      setSent((s) => Object.fromEntries(Object.entries(s).filter(([k, v]) => !(keys.includes(k) && v === body[k]))));
    return saveQueue.enqueue(id, body).then(
      (saved) => {
        // The response carries the saved fields (and the detail cache has it); the Key Result link comes with the refetch.
        settle(Object.keys(body).filter((k) => k in saved));
        return saved;
      },
      (e) => {
        // A refused value goes back to what the server has (F4).
        if (isRefused(e)) settle(Object.keys(body));
        throw e;
      },
    );
  };

  // DS6: every exit (Close, Escape, a switch, unmount) sends valid drafts and drops invalid ones out loud.
  // "Unchanged" means unchanged from what the screen shows (sent ?? server), so a save in flight is never reverted.
  const latest = useRef({ saveQueue, shown });
  latest.current = { saveQueue, shown };
  const flush = () => {
    const d = drafts.current;
    drafts.current = {};
    const { saveQueue: q, shown: sh } = latest.current;
    if (!sh("title")) return;
    const send = (body: Record<string, unknown>) =>
      q.enqueue(id, body).catch((e) =>
        isRefused(e)
          ? toast.error((e as Error).message)
          // A refused body with more than one key waits for Try again with the server's reason (8b item 3).
          : toast.error(isRefusalStatus(e) ? (e as Error).message : copy.failed, { action: { label: copy.retry, onClick: () => q.retry(id) } }),
      );
    if (d.title !== undefined) {
      if (titleError(d.title)) toast.error(copy.draftDropped(F.title));
      else if (d.title.trim() !== sh("title")) void send({ title: d.title.trim() });
    }
    if (d.startDate !== undefined || d.endDate !== undefined) {
      const start = d.startDate ?? sh("startDate");
      const end = d.endDate ?? sh("endDate");
      const bad = datesError(start, end);
      if (bad) toast.error(copy.draftDropped(bad.field === "start" ? F.start : F.end));
      else if (start !== sh("startDate") || end !== sh("endDate")) void send({ startDate: start, endDate: end });
    }
    if (d.progress !== undefined) {
      if (progressError(d.progress)) toast.error(copy.draftDropped(F.progress));
      else if (pct(d.progress) !== sh("progressPercentage")) void send({ progressPercentage: Number(d.progress) });
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    if (!open) return;
    return () => flushRef.current();
  }, [open]);
  const close = () => {
    flush();
    onClose();
  };

  // A 404 means it was deleted or is in another workspace: the page closes the panel (Review Focus 3).
  const gone = query.isError && String(query.error?.message).startsWith("404");
  const goneSent = useRef(false);
  useEffect(() => {
    if (gone && !goneSent.current) {
      goneSent.current = true;
      onGone();
    }
  }, [gone, onGone]);

  const titleId = useId();
  const startId = useId();
  const endId = useId();
  const progressId = useId();
  const err = (k: ErrorKey, message: string | null | undefined) => setErrors((e) => ({ ...e, [k]: message ?? undefined }));
  const onEnter = (commit: () => void) => (e: KeyboardEvent) => e.key === "Enter" && commit();

  const commitTitle = () => {
    const v = drafts.current.title;
    if (v === undefined) return;
    const bad = titleError(v);
    err("title", bad);
    if (bad) return;
    setDraft("title", undefined);
    if (v.trim() !== shown("title")) save({ title: v.trim() }).catch(noop);
  };
  const commitDates = () => {
    const { startDate, endDate } = drafts.current;
    if (startDate === undefined && endDate === undefined) return;
    const start = startDate ?? shown("startDate");
    const end = endDate ?? shown("endDate");
    const bad = datesError(start, end);
    setErrors((e) => ({ ...e, start: bad?.field === "start" ? bad.message : undefined, end: bad?.field === "end" ? bad.message : undefined }));
    if (bad) return;
    drafts.current = { ...drafts.current, startDate: undefined, endDate: undefined };
    rerender();
    if (start !== shown("startDate") || end !== shown("endDate")) save({ startDate: start, endDate: end }).catch(noop);
  };
  const commitProgress = () => {
    const v = drafts.current.progress;
    if (v === undefined) return;
    const bad = progressError(v);
    err("progress", bad);
    if (bad) return;
    setDraft("progress", undefined);
    if (pct(v) !== shown("progressPercentage")) save({ progressPercentage: Number(v) }).catch(noop);
  };
  const setStatus = (status: string) => {
    const before = shown("progressPercentage");
    save({ status })
      .then((saved) => {
        // Completed with no progress of its own: the server sets 100 (DS5).
        const after = pct(saved.progressPercentage);
        if (status === "completed" && after !== before) setAnnounce(copy.progressSet(Number(after)));
      })
      .catch(noop);
  };

  // The sync writes dates, status and progress (controller ruling F5); the rest stays editable.
  const locked = i ? isInitiativeSyncLocked(i) : false;
  const fromTasks = !i?.externalLink && (query.data?.taskCount ?? 0) > 0;
  const editDates = canEdit && !locked;
  const value = (k: keyof Drafts, key: string) => drafts.current[k] ?? shown(key);
  const inputProps = (k: ErrorKey, errId: string) => ({
    className: "input",
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? errId : undefined,
  });

  const status = shown("status");
  const stamp = (s: string) => <span className={cn("stamp", STAMP_TONE[s] ?? "stamp-quiet")}>{STATUS_LABELS[s] ?? s}</span>;
  const heading = i ? shown("title") : (
    <>
      <span className="sr-only">{copy.heading}</span>
      <Placeholder className="h-6 w-48" />
    </>
  );
  const headerActions = !i ? (
    <Placeholder className="h-5 w-20" />
  ) : (
    <>
      {canEdit && !locked ? (
        <SelectField label={F.status} value={status} onValueChange={setStatus} className="flex items-center gap-2" triggerClassName="w-auto border-0 bg-transparent px-0 shadow-none">
          {initiativeStatusEnum.enumValues.map((s) => <SelectItem key={s} value={s}>{stamp(s)}</SelectItem>)}
        </SelectField>
      ) : stamp(status)}
      <ReviewButton ws={workspaceId} ids={[id]} name={i.title} canEdit={canEdit} onSend={onClose} />
      <Link href={`/initiatives/${id}`} className="btn btn-line btn-sm ml-auto">{copy.openFullPage}</Link>
    </>
  );
  const intro = (!canEdit || (hidden && i)) && (
    <div className="flex flex-col items-start gap-2">
      {!canEdit && <p>{copy.readOnly}</p>}
      {hidden && i && (
        <>
          <p>{copy.hiddenNote}</p>
          <button type="button" className="btn btn-line btn-sm" onClick={onEditFilters}>{copy.editFilters}</button>
        </>
      )}
    </div>
  );
  const refused = state === "error" ? saveQueue.refusedOf(id) : null;
  const saveLine = (
    <div className={cn("flex min-h-9 items-center gap-2", PANEL_TEXT)}>
      <p aria-live="polite">
        {announce ?? (state === "saving" ? copy.saving : state === "saved" ? copy.saved : state === "error" ? <span className="alert-drift">{refused ?? copy.notSaved}</span> : "")}
      </p>
      {/* A refused save would fail the same way again: the reason, no Try again (F4), unless a failed body also waits. */}
      {state === "error" && saveQueue.hasFailed(id) && <button type="button" className="btn btn-line btn-sm" onClick={() => saveQueue.retry(id)}>{copy.retry}</button>}
    </div>
  );

  let body;
  if (gone) body = null;
  else if (query.isError) body = <Failed message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  else if (!i) {
    body = (
      <div aria-busy="true" className="mt-4 flex flex-col gap-3">
        <Placeholder className="h-10 w-full" />
        <Placeholder className="h-10 w-2/3" />
      </div>
    );
  } else {
    const kr = query.data?.kr;
    const krId = shown("keyResultId");
    const choices = krs.data?.keyResults ?? [];
    const current = choices.find((k) => k.id === krId);
    const plans = Array.from(new Set(choices.map((k) => k.planName)));
    // People only: an agent owns nothing in v1 (spec D5); a current owner not listed still shows below.
    const memberList = peopleOnly(members.data?.members ?? []);
    const owners = memberList.some((m) => m.userId === shown("ownerId"))
      ? memberList.map((m) => ({ id: m.userId, name: m.fullName ?? m.email }))
      : [{ id: i.ownerId, name: query.data?.owner?.fullName ?? i.ownerName ?? roadmapCopy.rows.unknownOwner }, ...memberList.map((m) => ({ id: m.userId, name: m.fullName ?? m.email }))];
    const teamList = teams.data?.teams ?? [];
    const teamName = teamList.find((t) => t.id === shown("teamId"))?.name ?? "";
    // Only teams the server lets this user assign, plus the current one so it still shows (F4).
    const teamOptions = assignable.some((t) => t.id === shown("teamId"))
      ? assignable
      : [...teamList.filter((t) => t.id === shown("teamId")), ...assignable];
    const assignees = query.data?.assignees ?? [];

    body = (
      <div className="flex flex-col">
        {canEdit && (
          <div className="field mt-4">
            <label className="label" htmlFor={titleId}>{F.title}</label>
            <input
              id={titleId}
              {...inputProps("title", `${titleId}-err`)}
              value={value("title", "title")}
              onChange={(e) => setDraft("title", e.target.value)}
              onBlur={commitTitle}
              onKeyDown={onEnter(commitTitle)}
            />
            <FieldError id={`${titleId}-err`} message={errors.title} />
          </div>
        )}

        <Section title={F.keyResult}>
          {canEdit && !krs.isError ? (
            <SelectField label={F.keyResult} value={krId} onValueChange={(v) => save({ keyResultId: v }).catch(noop)}>
              {!current && kr && <SelectItem value={kr.id}>{kr.title}</SelectItem>}
              {plans.map((p) => (
                <SelectGroup key={p}>
                  <SelectLabel>{p}</SelectLabel>
                  {choices.filter((k) => k.planName === p).map((k) => <SelectItem key={k.id} value={k.id}>{k.title}</SelectItem>)}
                </SelectGroup>
              ))}
            </SelectField>
          ) : (
            <ReadOnlyField label={F.keyResult}>{kr?.title ?? ""}</ReadOnlyField>
          )}
          {krs.isError && canEdit && <Failed onRetry={() => void krs.refetch()} />}
          {current && <Link href={`/plans/${current.planId}`} className="text-(--ed-accent) hover:underline">{current.planName}</Link>}
        </Section>

        <Section title={copy.schedule}>
          {editDates ? (
            <div className="grid grid-cols-2 gap-3" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && commitDates()}>
              <div className="field">
                <label className="label" htmlFor={startId}>{F.start}</label>
                <input id={startId} type="date" {...inputProps("start", `${startId}-err`)} value={value("startDate", "startDate")} onChange={(e) => setDraft("startDate", e.target.value)} />
                <FieldError id={`${startId}-err`} message={errors.start} />
              </div>
              <div className="field">
                <label className="label" htmlFor={endId}>{F.end}</label>
                <input id={endId} type="date" {...inputProps("end", `${endId}-err`)} value={value("endDate", "endDate")} onChange={(e) => setDraft("endDate", e.target.value)} />
                <FieldError id={`${endId}-err`} message={errors.end} />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <ReadOnlyField label={F.start}>{fullDate(i.startDate)}</ReadOnlyField>
              <ReadOnlyField label={F.end}>{fullDate(i.endDate)}</ReadOnlyField>
              {locked && (
                <>
                  <ReadOnlyField label={F.status}>{STATUS_LABELS[status] ?? status}</ReadOnlyField>
                  <ReadOnlyField label={F.progress}>{`${shown("progressPercentage")}%`}</ReadOnlyField>
                </>
              )}
              {locked && <p className={cn("col-span-2", PANEL_TEXT)}>{roadmapCopy.board.synced(syncLockedSource(i) ?? i.externalIntegrationType ?? "")}</p>}
            </div>
          )}
          {!canEdit ? (
            <>
              <ReadOnlyField label={F.owner}>{query.data?.owner?.fullName ?? i.ownerName ?? roadmapCopy.rows.unknownOwner}</ReadOnlyField>
              <ReadOnlyField label={F.team}>{teamName}</ReadOnlyField>
              {!locked && <ReadOnlyField label={F.progress}>{`${shown("progressPercentage")}%`}</ReadOnlyField>}
            </>
          ) : (
            <>
              {members.isError || teams.isError ? (
                <Failed onRetry={() => void Promise.all([members.refetch(), teams.refetch()])} />
              ) : (
                <>
                  <SelectField label={F.owner} value={shown("ownerId")} onValueChange={(v) => save({ ownerId: v }).catch(noop)}>
                    {owners.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                  </SelectField>
                  <SelectField label={F.team} value={shown("teamId")} onValueChange={(v) => save({ teamId: v }).catch(noop)}>
                    {teamOptions.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                  </SelectField>
                </>
              )}
              {fromTasks && !locked && <p className={PANEL_TEXT}>Progress from tasks · {shown("progressPercentage")}%</p>}
              {!locked && !fromTasks && <div className="field">
                <label className="label" htmlFor={progressId}>{F.progress}</label>
                <input
                  id={progressId}
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  {...inputProps("progress", `${progressId}-err`)}
                  value={value("progress", "progressPercentage")}
                  onChange={(e) => setDraft("progress", e.target.value)}
                  onBlur={commitProgress}
                  onKeyDown={onEnter(commitProgress)}
                />
                <FieldError id={`${progressId}-err`} message={errors.progress} />
              </div>}
            </>
          )}
        </Section>

        <DependenciesSection workspaceId={workspaceId} initiativeId={id} canEdit={canEdit} />

        <Section title={F.assignees}>
          {assignees.length === 0 ? (
            <p className={PANEL_TEXT}>{initiativeDetailCopy.empty.assignees}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {assignees.map((a) => <li key={a.userId} className="text-(--ink-1)">{a.fullName}</li>)}
            </ul>
          )}
        </Section>
      </div>
    );
  }

  return (
    <RoadmapSidePanel open={open} heading={heading} headerActions={headerActions} intro={intro || undefined} footer={canEdit ? saveLine : undefined} onClose={close}>
      {body}
    </RoadmapSidePanel>
  );
}
