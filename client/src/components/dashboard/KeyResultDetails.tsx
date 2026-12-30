import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Pill } from "@/components/shared/Atoms";
import { Loader2, X, Sparkles, ArrowUp, FileText } from "lucide-react";
import { formatKRValue, krValueLabel } from "@/lib/utils";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import { Link } from "wouter";
import { parseDateOnly } from "@/lib/date-only";
import { initiativeStatusLabel, initiativeStatusTone } from "@/lib/initiative-status-tone";
import { tokens } from "@/lib/design-tokens";
import { formatInUserTz } from "@/lib/format-date";
import { useFormattedDate } from "@/hooks/use-formatted-date";
import { krDetailCopy } from "@/lib/copy/krDetail";
import { formatKrAmount } from "@/lib/format-metric";
import { KrProgressChart } from "./KrProgressChart";
import type { ChartPoint } from "./KrProgressChart.helpers";
import { useKRCheckins, useKrInitiatives, useUpdateKeyResult } from "@/hooks/use-api";
import type { KeyResult, KRCheckin } from "@/hooks/use-api";
import { useAuth } from "@/context/AuthContext";
import { useUserPrefs } from "@/hooks/use-user-prefs";
import { KrContributesTo, KrForecast, KrPaceRead, useKrPredictedFinal, useKrSignals } from "@/edition";
import { apiRequest } from "@/lib/queryClient";
import { usePace } from "@/layouts/AppLayout";
import { toast } from "sonner";

/**
 * The Edit KR form's Baseline and Target as numbers, or null when either is
 * empty or not a number. A cleared field must never save as 0 (M27, code
 * review 2026-07-07): baseline == target == 0 renders 0% forever. A Key Result
 * nobody has measured may keep an empty Baseline (null, left out of the save):
 * its first check-in sets it.
 */
export function parseKrEditValues(
  baseline: string,
  target: string,
  baselineMayStayEmpty = false,
): { baseline: number | null; target: number } | null {
  if (target.trim() === "") return null;
  if (baseline.trim() === "") {
    const t = Number(target);
    return baselineMayStayEmpty && !Number.isNaN(t) ? { baseline: null, target: t } : null;
  }
  const b = Number(baseline);
  const t = Number(target);
  if (Number.isNaN(b) || Number.isNaN(t)) return null;
  return { baseline: b, target: t };
}

// getKRCheckins returns desc(createdAt) - newest first - so the latest
// check-in is element 0, NOT the last element. (Ch.3 D6 fix.)
export function pickLastCheckin<T>(checkins: T[]): T | null {
  return checkins.length > 0 ? checkins[0] : null;
}

interface KeyResultDetailsProps {
  isOpen: boolean;
  onClose: () => void;
  keyResult: KeyResult | null;
  onCreateCheckIn: () => void;
  workspaceId?: string | null;
  planId?: string | null;
  objectiveTitle?: string;
  planName?: string;
  teamId?: string | null;
}

type PillTone = "violet" | "red" | "amber" | "green" | "neutral";

function statusToTone(status: string): PillTone {
  switch (status) {
    case "on_track":
    case "achieved":
      return "green";
    case "at_risk":
      return "amber";
    case "behind":
      return "red";
    default:
      return "neutral";
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case "on_track":
      return "On Track";
    case "at_risk":
      return "At Risk";
    case "behind":
      return "Behind";
    case "achieved":
      return "Achieved";
    case "not_started":
      return "Not Started";
    default:
      return status;
  }
}

// Null when nobody measured a baseline or a current value: that is no progress
// to show, not 0%.
function computeProgress(baseline: string | null, target: string | null, current: string | null): number | null {
  if (baseline == null || current == null) return null;
  const b = parseFloat(baseline);
  const t = parseFloat(target || "0");
  const c = parseFloat(current);
  if (t === b) return c >= t ? 100 : 0;
  const progress = ((c - b) / (t - b)) * 100;
  return Math.min(100, Math.max(0, Math.round(progress)));
}

function buildChartPoints(
  checkins: KRCheckin[],
  baseline: string | null,
  target: string | null,
  tz: string | null,
): ChartPoint[] {
  if (checkins.length === 0) return [];
  const b = parseFloat(baseline || "0");
  const t = parseFloat(target || "0");
  const sorted = [...checkins].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  // Show first + last labels; others empty so x-axis isn't crowded.
  const lastIdx = sorted.length - 1;
  return sorted.map((c, i) => {
    const val = parseFloat(c.newValue);
    const pct = t === b ? (val >= t ? 100 : 0) : ((val - b) / (t - b)) * 100;
    const showLabel = i === 0 || i === lastIdx;
    return {
      date: c.createdAt,
      label: showLabel ? formatInUserTz(c.createdAt, "d MMM", tz) : "",
      value: val,
      pct: Math.min(100, Math.max(0, Math.round(pct))),
    };
  });
}

// Mono-uppercase section label (matches the right-rail style in the design).
function RailLabel({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        font: '600 10.5px/1 var(--mono)',
        letterSpacing: "0.12em",
        color: tokens.fg.muted,
        textTransform: "uppercase",
        marginBottom: 10,
      }}
    >
      {children}
    </div>
  );
}

export function KeyResultDetails({
  isOpen,
  onClose,
  keyResult,
  onCreateCheckIn,
  workspaceId,
  planId,
  objectiveTitle,
  planName,
  teamId,
}: KeyResultDetailsProps) {
  const { currentWorkspace } = useAuth();
  const { prefs } = useUserPrefs();
  const formatDate = useFormattedDate();
  const canEdit = currentWorkspace?.role !== "viewer";
  const { openChat } = usePace();
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBaseline, setEditBaseline] = useState("");
  const [editTarget, setEditTarget] = useState("");
  const [editUnit, setEditUnit] = useState("");

  const updateKR = useUpdateKeyResult(workspaceId || "", planId || "", keyResult?.id || "");
  const predictedFinal = useKrPredictedFinal(keyResult?.id);

  // G5 inline check-in: the sheet's own quick-log form (header + baseline-
  // empty-state both open it). Deliberately separate from CheckInModal (the
  // parent-owned dialog opened via onCreateCheckIn): that flow keeps its
  // date/status/comment fields and its own toast; this one is a single
  // "New value" field with NO toast; the heading/stamp updating in place
  // (via the checkins-query invalidation below) IS the confirmation (G5).
  const queryClient = useQueryClient();
  const [isInlineCheckinOpen, setIsInlineCheckinOpen] = useState(false);
  const [inlineCheckinValue, setInlineCheckinValue] = useState("");
  const [isSubmittingInlineCheckin, setIsSubmittingInlineCheckin] = useState(false);
  const [justLoggedCheckin, setJustLoggedCheckin] = useState(false);

  const handleInlineCheckinSave = async () => {
    if (!keyResult || !workspaceId || !planId) return;
    const numValue = Number(inlineCheckinValue);
    if (Number.isNaN(numValue)) {
      toast.error("Please enter a valid number.");
      return;
    }
    setIsSubmittingInlineCheckin(true);
    try {
      const res = await apiRequest(
        "POST",
        `/api/workspaces/${workspaceId}/plans/${planId}/key-results/${keyResult.id}/checkins`,
        {
          newValue: numValue,
          status: keyResult.status === "not_started" ? "on_track" : keyResult.status,
        },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to log check-in");
      }
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspaceId}/plans/strategy-hierarchy`] });
      queryClient.invalidateQueries({
        queryKey: [`/api/workspaces/${workspaceId}/plans/${planId}/key-results/${keyResult.id}/checkins`],
      });
      setJustLoggedCheckin(true);
      setIsInlineCheckinOpen(false);
      setInlineCheckinValue("");
      // No toast.success (G5): the sheet stays open, heading/stamp/bar update instead.
    } catch (err: any) {
      toast.error(err.message || "Something went wrong");
    } finally {
      setIsSubmittingInlineCheckin(false);
    }
  };

  // DD2: the KR's signal links (value feeds, suggestions). Null in the free edition.
  const krSignals = useKrSignals(workspaceId ?? null, keyResult?.id ?? null);

  const { data: checkinsData, isLoading: checkinsLoading } = useKRCheckins(
    workspaceId ?? null,
    planId ?? null,
    keyResult?.id ?? null,
  );
  const checkins = checkinsData?.checkins ?? [];

  const { data: linkedData } = useKrInitiatives(workspaceId ?? null, keyResult?.id ?? null);
  const linkedInitiatives = linkedData?.data.initiatives;

  // Memoize chart points so the SVG doesn't re-animate on each render.
  const chartPoints = useMemo(
    () => buildChartPoints(checkins, keyResult?.baseline ?? null, keyResult?.target ?? null, prefs.timezone),
    [checkins, keyResult?.baseline, keyResult?.target, prefs.timezone],
  );

  const handleEditOpen = () => {
    if (!keyResult) return;
    setEditTitle(keyResult.title);
    setEditBaseline(keyResult.baseline == null ? "" : formatKRValue(keyResult.baseline));
    setEditTarget(formatKRValue(keyResult.target));
    setEditUnit(keyResult.unit ?? "count");
    setIsEditOpen(true);
  };

  const handleEditSave = () => {
    const values = parseKrEditValues(editBaseline, editTarget, keyResult?.baseline == null);
    if (!values) {
      toast.error("Please enter a valid baseline and target number.");
      return;
    }
    updateKR.mutate(
      {
        title: editTitle.trim(),
        ...(values.baseline === null ? {} : { baseline: values.baseline }),
        target: values.target,
        unit: editUnit,
      } as any,
      {
        onSuccess: () => {
          toast.success("Key result updated");
          setIsEditOpen(false);
        },
        onError: () => {
          toast.error("Failed to update key result");
        },
      },
    );
  };

  if (!keyResult) return null;

  const displayUnit = keyResult.unit && keyResult.unit !== "count" ? keyResult.unit : "";
  const lastCheckin = pickLastCheckin(checkins);
  // G5: a just-logged check-in refetches `checkins` (invalidated above), so
  // the newest row already reflects it; reading through it here is what
  // makes the headline/stamp update inline without a parent-owned re-fetch
  // of the KR prop itself.
  const effectiveCurrentValue = lastCheckin ? lastCheckin.newValue : keyResult.currentValue;
  const effectiveStatus = lastCheckin?.status || keyResult.status;
  const progress = computeProgress(keyResult.baseline, keyResult.target, effectiveCurrentValue);
  const tone = statusToTone(effectiveStatus);
  const label = statusLabel(effectiveStatus);
  const lastUpdate = lastCheckin
    ? formatDistanceToNow(new Date(lastCheckin.createdAt), { addSuffix: true })
    : null;
  const sourceLabel = krSignals?.sourceLabel;
  const eyebrow = sourceLabel
    ? `KEY RESULT · READING LIVE FROM ${sourceLabel.toUpperCase()}`
    : "KEY RESULT · MANUAL";
  // Pace gap suffix (G15): only when the prediction UI actually has a number.
  const paceGap = predictedFinal != null ? predictedFinal - Number(keyResult.target ?? 0) : null;

  return (
    <>
      <Sheet open={isOpen} onOpenChange={onClose}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-[90vw] md:max-w-[1200px] p-0 overflow-y-auto sm:rounded-l-xl bg-(--paper) border-l border-(--rule) [&>button:first-child]:hidden"
        >
          {/* Header (spec 6.6): close .iconbtn, crumb, Edit .btn-line, Log a check-in .btn-ink.
              The built-in Radix close (rendered inside SheetContent) is hidden below;
              this header owns the one visible close control (G8). */}
          <div className="sticky top-0 z-10 px-6 sm:px-8 py-4 flex items-center gap-3 bg-(--paper) border-b border-(--rule)">
            <button type="button" aria-label="Close" className="iconbtn" onClick={onClose}>
              <X size={14} />
            </button>
            <div className="crumb flex items-center gap-2 min-w-0 flex-1">
              {planName && <span className="truncate max-w-[200px]">{planName}</span>}
              {objectiveTitle && objectiveTitle !== planName && (
                <>
                  <span>/</span>
                  <span className="truncate max-w-[300px]">{objectiveTitle}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                className="btn btn-line btn-sm"
                onClick={() => {
                  if (!canEdit) {
                    toast.error("Your permission level is Viewer.");
                    return;
                  }
                  handleEditOpen();
                }}
                data-testid="kr-detail-edit"
              >
                <FileText size={13} />
                {krDetailCopy.actions.edit}
              </button>
              <button
                type="button"
                className="btn btn-ink btn-sm"
                onClick={() => {
                  if (!canEdit) {
                    toast.error("Your permission level is Viewer.");
                    return;
                  }
                  setIsInlineCheckinOpen(true);
                }}
                data-testid="kr-detail-checkin"
              >
                {krDetailCopy.actions.createCheckin}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-12 min-h-[calc(100vh-73px)]">
            {/* Main (left) */}
            <div
              className="col-span-12 lg:col-span-8 p-6 sm:p-8"
              style={{ borderRight: `1px solid ${tokens.border.subtle}` }}
            >
              {/* Title row (spec 6.6, G8): eyebrow + SheetTitle serif h1 (KR name +
                  mono current -> target, wrapping allowed, G15.7) + stamp line. */}
              <p className="eyebrow mb-2">{eyebrow}</p>
              <SheetTitle asChild>
                <h1 className="text-balance">
                  {keyResult.title}{" "}
                  <span className="mono text-(--ink-3)">
                    {effectiveCurrentValue == null
                      ? krDetailCopy.empty.notMeasured
                      : formatKrAmount(effectiveCurrentValue, displayUnit)}{" "}
                    → {formatKrAmount(keyResult.target, displayUnit)}
                  </span>
                </h1>
              </SheetTitle>
              <div className="flex flex-wrap items-center gap-3 mt-3">
                <Pill tone={tone} dot style={{ padding: "3px 9px", font: '600 11px/1 var(--sans)' }}>
                  {label}
                  {paceGap != null && (
                    <span className="mono">
                      {" "}
                      · {paceGap >= 0 ? "+" : ""}
                      {formatKRValue(paceGap)}
                      {displayUnit} vs target
                    </span>
                  )}
                </Pill>
                <span
                  style={{
                    font: '500 13px/1 var(--mono)',
                    color: tokens.fg[3],
                  }}
                >
                  {krValueLabel(effectiveCurrentValue, krDetailCopy.empty.notMeasured)} / {formatKrAmount(keyResult.target, displayUnit)}
                </span>
                <span style={{ font: '400 11.5px/1 var(--sans)', color: tokens.fg.muted }}>
                  Owner {keyResult.ownerName ?? "unknown"}
                  {lastUpdate && ` · last check-in ${lastUpdate}`}
                </span>
                {/* DD2 tier-1: quiet attribution when the KR is auto-fed from a signal */}
                {krSignals?.attribution}
              </div>
              {isInlineCheckinOpen && (
                <form
                  className="flex flex-wrap items-end gap-3 mt-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleInlineCheckinSave();
                  }}
                >
                  <div className="field">
                    <label className="label" htmlFor="kr-inline-checkin-value">
                      New value
                    </label>
                    <input
                      id="kr-inline-checkin-value"
                      className="input"
                      type="number"
                      value={inlineCheckinValue}
                      onChange={(e) => setInlineCheckinValue(e.target.value)}
                      placeholder={krValueLabel(effectiveCurrentValue, "")}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-ink btn-sm"
                    disabled={!inlineCheckinValue || isSubmittingInlineCheckin}
                    aria-busy={isSubmittingInlineCheckin}
                  >
                    {krDetailCopy.actions.saveCheckin}
                  </button>
                  <button
                    type="button"
                    className="btn btn-line btn-sm"
                    onClick={() => setIsInlineCheckinOpen(false)}
                  >
                    Cancel
                  </button>
                </form>
              )}

              {/* Pace KR read slot (Ch.3 T8) */}
              {workspaceId && planId && (
                <KrPaceRead
                  workspaceId={workspaceId}
                  planId={planId}
                  krId={keyResult.id}
                  onLogCheckin={onCreateCheckIn}
                />
              )}

              {/* DD2 tier-2 value-feed nudges moved to the rail's "Value feed"
                  disclosure group below (spec 6.6 rail enumeration). */}

              {/* Progress against pace (spec 6.6): ruled, not boxed (G2) */}
              <div className="rulehead">
                <h2>{krDetailCopy.sections.chart}</h2>
                <div className="actions flex items-center gap-3 flex-wrap text-(--ink-3)">
                  <span className="inline-flex items-center gap-1.5">
                    <span style={{ width: 10, height: 2, background: tokens.accent.violetLight, borderRadius: 1 }} />
                    {krDetailCopy.chart.actual}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span style={{ width: 10, height: 2, background: tokens.status.successLight, borderRadius: 1 }} />
                    {krDetailCopy.chart.target}
                  </span>
                  {chartPoints.length >= 2 && (
                    <span className="inline-flex items-center gap-1.5">
                      <span style={{ width: 10, height: 2, background: tokens.accent.pink, borderRadius: 1 }} />
                      {krDetailCopy.chart.forecast}
                    </span>
                  )}
                </div>
              </div>

              {chartPoints.length > 0 ? (
                <KrProgressChart
                  points={chartPoints}
                  targetLabel={formatKrAmount(keyResult.target, displayUnit)}
                  showForecast
                />
              ) : (
                <>
                  <KrProgressChart
                    points={[]}
                    targetLabel={formatKrAmount(keyResult.target, displayUnit)}
                    baselineOnly
                  />
                  <div className="flex items-center justify-between flex-wrap gap-3 mt-3">
                    {checkinsLoading ? (
                      <span className="inline-flex items-center gap-2 text-(--ink-3)">
                        <Loader2 size={14} className="animate-spin" />
                        Loading check-ins…
                      </span>
                    ) : (
                      <>
                        <span className="text-(--ink-3)">
                          {keyResult.baseline == null
                            ? krDetailCopy.empty.noBaselineCheckinTitle
                            : krDetailCopy.empty.noCheckins.title}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ink btn-sm"
                          onClick={() => setIsInlineCheckinOpen(true)}
                        >
                          {krDetailCopy.actions.createCheckin}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}

              {/* Baseline / Current / Target */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mt-4">
                <FooterStat
                  label={krDetailCopy.footer.baseline}
                  value={krValueLabel(keyResult.baseline, krDetailCopy.empty.noBaseline)}
                  sub={null}
                  barWidth={0}
                  barColor={tokens.status.successLight}
                />
                <FooterStat
                  label={krDetailCopy.footer.current}
                  value={effectiveCurrentValue == null ? krDetailCopy.empty.notMeasured : formatKrAmount(effectiveCurrentValue, displayUnit)}
                  sub={progress == null ? null : `Progress ${progress}%`}
                  subColor={tokens.accent.violetLight}
                  barWidth={progress ?? 0}
                  barColor={tokens.accent.violet}
                  labelHighlighted
                  animate={justLoggedCheckin}
                />
                <FooterStat
                  label={krDetailCopy.footer.target}
                  value={formatKrAmount(keyResult.target, displayUnit)}
                  sub={null}
                  barWidth={0}
                  barColor={tokens.border.default}
                />
              </div>

              {/* Work progress: the weighted initiatives line, beside (never
                  instead of) the value progress above. Null shows nothing. */}
              {keyResult.workProgress != null && (
                <div className="mt-4" data-testid="kr-work-progress">
                  <FooterStat
                    label={krDetailCopy.footer.workProgress}
                    value={`${keyResult.workProgress}%`}
                    sub={null}
                    barWidth={keyResult.workProgress}
                    barColor={tokens.accent.violetLight}
                  />
                  <p className="mt-2 text-(--ink-2)">{krDetailCopy.footer.workProgressCaption}</p>
                </div>
              )}

              {/* Check-ins (spec 6.6 order): the history list stays a .card (T6) */}
              <div className="rulehead">
                <h2>{krDetailCopy.sections.checkins}</h2>
                <span className="actions text-(--ink-3) mono">
                  {checkins.length} check-in{checkins.length === 1 ? "" : "s"}
                </span>
              </div>

              <div className="card overflow-hidden">
                {checkinsLoading && (
                  <div className="px-4 py-4 flex items-center gap-2 text-sm" style={{ color: tokens.fg.muted }}>
                    <Loader2 size={14} className="animate-spin" /> Loading check-ins…
                  </div>
                )}

                {!checkinsLoading && checkins.length === 0 && (
                  <p className="px-4 py-4 text-(--ink-3)">{krDetailCopy.empty.noCheckinsLogged}</p>
                )}

                {[...checkins].reverse().map((checkin, i, arr) => {
                  const checkinProgress = computeProgress(keyResult.baseline, keyResult.target, checkin.newValue);
                  const isLast = i === arr.length - 1;
                  const isPace = (checkin.userId ?? "").toLowerCase().includes("pace");
                  const day = formatDate(checkin.createdAt, "d");
                  const month = formatDate(checkin.createdAt, "MMM");
                  // Add a 2-digit year suffix when the check-in is from a
                  // different calendar year - without it, multi-year timelines
                  // are ambiguous (Jan 4 '25 vs Jan 4 '26).
                  const checkinYear = formatDate(checkin.createdAt, "yyyy");
                  const showYear = checkinYear !== String(new Date().getFullYear());
                  const monthLabel = showYear
                    ? `${month} '${checkinYear.slice(-2)}`
                    : month;
                  const checkinTone = statusToTone(checkin.status || keyResult.status);
                  return (
                    <div
                      key={checkin.id}
                      className={isPace ? "flex gap-3 sm:gap-4 px-4 py-3.5 pacecard" : "flex gap-3 sm:gap-4 px-4 py-3.5"}
                      style={{
                        borderBottom: isLast ? "none" : `1px solid ${tokens.border.subtle}`,
                      }}
                      data-testid="kr-checkin-row"
                      data-checkin-anchor={checkin.id}
                    >
                      <div
                        className="text-center shrink-0"
                        style={{
                          width: 36,
                          font: '500 11px/1.3 var(--mono)',
                          color: tokens.fg[4],
                        }}
                      >
                        <div style={{ fontWeight: 600, color: tokens.fg[1], fontSize: 13 }}>{day}</div>
                        <div
                          style={{
                            textTransform: "uppercase",
                            letterSpacing: "0.06em",
                            color: tokens.fg.muted,
                            marginTop: 3,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {monthLabel}
                        </div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                          <span style={{ font: '600 12.5px/1 var(--sans)', color: tokens.fg[2] }}>
                            {isPace ? "Pace" : (checkin.userFullName?.trim() || "Member")}
                          </span>
                          <span
                            style={{
                              width: 3,
                              height: 3,
                              borderRadius: 999,
                              background: tokens.border.strong,
                            }}
                          />
                          <Pill tone={checkinTone} dot style={{ padding: "2px 7px", font: '500 10px/1 var(--sans)' }}>
                            {statusLabel(checkin.status || keyResult.status)}
                          </Pill>
                          <span
                            className="ml-auto"
                            style={{
                              font: '500 11.5px/1 var(--mono)',
                              color: tokens.accent.violetLight,
                            }}
                          >
                            {formatKRValue(checkin.newValue)}
                            {checkinProgress != null && ` (${checkinProgress}%)`}
                          </span>
                        </div>
                        {checkin.comment && (
                          <p style={{ font: '400 12.5px/1.45 var(--sans)', color: tokens.fg[4], margin: 0 }}>
                            {checkin.comment}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* Linked work (spec 6.6 order): the initiatives linked to this
                  KR, newest first. Nothing renders under the heading until the
                  list has answered, so the empty line is never a guess. */}
              <div className="rulehead">
                <h2>{krDetailCopy.sections.linkedWork}</h2>
              </div>
              {linkedInitiatives?.length === 0 && (
                <p className="text-(--ink-3)">{krDetailCopy.empty.noLinkedWork}</p>
              )}
              {!!linkedInitiatives?.length && (
                <div className="card overflow-hidden">
                  {linkedInitiatives.map((init) => (
                    <Link key={init.id} asChild href={`/initiatives/${init.id}`}>
                      <a
                        href={`/initiatives/${init.id}`}
                        className="row first:border-t-0"
                        data-testid="kr-linked-initiative-row"
                      >
                        <span className="flex-1 min-w-0 truncate">{init.title}</span>
                        <span className="caption mono whitespace-nowrap">
                          {format(parseDateOnly(init.startDate), "d MMM")} to{" "}
                          {format(parseDateOnly(init.endDate), "d MMM yyyy")}
                        </span>
                        <Pill tone={initiativeStatusTone(init.status)} dot>
                          {initiativeStatusLabel(init.status)}
                        </Pill>
                      </a>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Right rail (spec 6.6): .railblk disclosure groups, details +
                prediction open by default, relations/signals/value feed closed.
                Stacks under main below 768 (Tailwind col-span). */}
            <aside className="col-span-12 lg:col-span-4 p-6 sm:p-8 overflow-auto">
              {/* Ask Pace: not one of the enumerated disclosure groups; kept
                  as an always-visible block above them (feature preserved). */}
              <p className="eyebrow mb-2">{krDetailCopy.sections.askPace}</p>
              <div className="pacecard">
                <div className="flex items-start gap-3">
                  <Sparkles size={13} className="text-(--ed-accent) shrink-0" />
                  <div className="min-w-0">
                    <div style={{ font: '600 13px/1.3 var(--sans)', color: tokens.fg[1] }}>
                      {krDetailCopy.rail.askPaceTitle}
                    </div>
                    <div
                      style={{
                        font: '400 12px/1.5 var(--sans)',
                        color: tokens.fg[4],
                        marginTop: 5,
                      }}
                    >
                      {krDetailCopy.rail.askPaceBody}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ink btn-sm btn-block mt-3"
                  onClick={() => {
                    if (!keyResult) return;
                    const message = krDetailCopy.rail.askPacePrefill(
                      keyResult.title,
                      effectiveCurrentValue == null ? null : formatKRValue(effectiveCurrentValue),
                      keyResult.baseline == null ? null : formatKRValue(keyResult.baseline),
                      formatKRValue(keyResult.target),
                      displayUnit || "",
                    );
                    onClose();
                    openChat(message);
                  }}
                  data-testid="kr-detail-generate-checkin"
                >
                  <Sparkles size={11} />
                  {krDetailCopy.actions.generateCheckin}
                </button>
              </div>

              <details className="railblk" open>
                <summary className="eyebrow cursor-pointer">{krDetailCopy.sections.details}</summary>
                <div className="grid grid-cols-2 gap-3.5 mt-3">
                  <DetailCell label={krDetailCopy.details.status}>
                    <Pill tone={tone} dot style={{ padding: "3px 8px", font: '500 11px/1 var(--sans)' }}>
                      {label}
                    </Pill>
                  </DetailCell>
                  <DetailCell label={krDetailCopy.details.weight}>
                    <span style={{ font: '600 13px/1 var(--sans)', color: tokens.fg[1] }}>
                      {keyResult.weight ?? "1"}x
                    </span>
                  </DetailCell>
                  <DetailCell label={krDetailCopy.details.frequency}>
                    <span
                      style={{ font: '600 13px/1 var(--sans)', color: tokens.fg[1], textTransform: "capitalize" }}
                    >
                      {keyResult.measurementFrequency || "Weekly"}
                    </span>
                  </DetailCell>
                  <DetailCell label={krDetailCopy.details.checkins}>
                    <span style={{ font: '600 13px/1 var(--sans)', color: tokens.fg[1] }}>{checkins.length}</span>
                  </DetailCell>
                </div>
                {keyResult.description && (
                  <div className="mt-4">
                    <RailLabel>Description</RailLabel>
                    <p style={{ font: '400 12.5px/1.55 var(--sans)', color: tokens.fg[4], margin: 0 }}>
                      {keyResult.description}
                    </p>
                  </div>
                )}
              </details>

              <KrForecast keyResultId={keyResult.id} />

              {objectiveTitle && (
                <details className="railblk">
                  <summary className="eyebrow cursor-pointer">{krDetailCopy.sections.relations}</summary>
                  <div className="mt-3">
                    {objectiveTitle && (
                      <div className="mb-3">
                        <div
                          style={{
                            font: '500 10.5px/1 var(--mono)',
                            letterSpacing: "0.06em",
                            color: tokens.fg.muted,
                            textTransform: "uppercase",
                            marginBottom: 6,
                          }}
                        >
                          {krDetailCopy.rail.parentObjective}
                        </div>
                        <div
                          className="flex items-start gap-2"
                          style={{ font: '500 13px/1.4 var(--sans)', color: tokens.accent.violetLight }}
                        >
                          <ArrowUp size={11} style={{ marginTop: 2, color: tokens.accent.violetLight }} />
                          <span>{objectiveTitle}</span>
                        </div>
                      </div>
                    )}
                    {KrContributesTo && workspaceId && (
                      <KrContributesTo workspaceId={workspaceId} teamId={teamId} keyResult={keyResult} />
                    )}
                  </div>
                </details>
              )}

              {krSignals?.rail}
            </aside>
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="bg-card border-border text-foreground sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Key Result</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Title</label>
              <Input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="bg-muted border-border text-foreground"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Unit</label>
              <Select value={editUnit} onValueChange={setEditUnit}>
                <SelectTrigger className="bg-muted border-border text-foreground">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-card border-border">
                  <SelectItem value="count">Count (1, 2, 3...)</SelectItem>
                  <SelectItem value="%">Percentage (%)</SelectItem>
                  <SelectItem value="$">Currency ($)</SelectItem>
                  <SelectItem value="users">Users</SelectItem>
                  <SelectItem value="points">Points / Score</SelectItem>
                  <SelectItem value="days">Days</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Baseline</label>
                <Input
                  type="number"
                  value={editBaseline}
                  onChange={(e) => setEditBaseline(e.target.value)}
                  className="bg-muted border-border text-foreground"
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Target</label>
                <Input
                  type="number"
                  value={editTarget}
                  onChange={(e) => setEditTarget(e.target.value)}
                  className="bg-muted border-border text-foreground"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsEditOpen(false)} className="text-muted-foreground">
              Cancel
            </Button>
            <Button
              onClick={handleEditSave}
              disabled={!editTitle.trim() || !parseKrEditValues(editBaseline, editTarget, keyResult.baseline == null) || updateKR.isPending}
              className="bg-primary hover:bg-primary/90"
            >
              {updateKR.isPending && <Loader2 size={14} className="animate-spin mr-2" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FooterStat({
  label,
  value,
  sub,
  subColor,
  barWidth,
  barColor,
  labelHighlighted,
  animate,
}: {
  label: string;
  value: string;
  sub: string | null;
  subColor?: string;
  barWidth: number;
  barColor: string;
  labelHighlighted?: boolean;
  /** G5: one `bar-grow` run right after a check-in is logged. */
  animate?: boolean;
}) {
  return (
    <div>
      <div
        style={{
          font: '500 10.5px/1 var(--mono)',
          letterSpacing: "0.1em",
          color: labelHighlighted ? tokens.accent.violetLight : tokens.fg.muted,
          textTransform: "uppercase",
          marginBottom: 6,
        }}
      >
        {label}
      </div>
      <div className="flex items-baseline gap-2">
        <span style={{ font: '700 18px/1 var(--sans)', color: tokens.fg[1] }}>{value}</span>
        {sub && (
          <span style={{ font: '600 13px/1 var(--sans)', color: subColor ?? tokens.fg.muted }}>{sub}</span>
        )}
      </div>
      <div
        style={{
          marginTop: 8,
          height: 4,
          background: tokens.border.subtle,
          borderRadius: 999,
          overflow: "hidden",
        }}
      >
        {barWidth > 0 && (
          <div
            data-animate={animate ? "1" : undefined}
            style={{
              width: `${Math.min(100, Math.max(0, barWidth))}%`,
              height: "100%",
              background: barColor,
            }}
          />
        )}
      </div>
    </div>
  );
}

function DetailCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div
        style={{
          font: '500 10.5px/1 var(--sans)',
          color: tokens.fg.muted,
          textTransform: "uppercase",
          letterSpacing: "0.08em",
          marginBottom: 6,
        }}
      >
        {label}
      </div>
      {children}
    </div>
  );
}

