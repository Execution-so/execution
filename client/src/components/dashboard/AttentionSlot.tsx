import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useAttentionSlot } from "@/hooks/use-attention-slot";
import { useAttentionSlotSeries } from "@/hooks/use-dashboard-metrics";
import type { SlotSeverity } from "@/components/dashboard/attention-slot-registry";
import { tokens } from "@/lib/design-tokens";

/**
 * One tile inside `<AttentionStrip>`. Reads from the slot registry +
 * `useAttentionSlot` hook; renders the v2 StatCard chrome with severity-
 * scoped tone tints.
 *
 * Severity tones (per design):
 *   none/info → quiet neutral chrome
 *   warn      → amber accent
 *   critical  → red accent + violet-light count for emphasis
 *
 * Tile chrome lives here so the picker preview stays consistent - don't
 * move it into AttentionStrip.
 */

const TONE_STYLES: Record<
  SlotSeverity,
  { border: string; labelColor: string; countColor: string; iconColor: string; bg: string }
> = {
  none: {
    border: tokens.border.default,
    labelColor: tokens.fg[4],
    countColor: tokens.fg[1],
    iconColor: tokens.fg[4],
    bg: tokens.bg.surface,
  },
  info: {
    border: tokens.border.default,
    labelColor: tokens.fg[4],
    countColor: tokens.fg[1],
    iconColor: tokens.accent.violetLight,
    bg: tokens.bg.surface,
  },
  warn: {
    border: tokens.status.warning,
    labelColor: tokens.status.warningLight,
    countColor: tokens.fg[1],
    iconColor: tokens.status.warningLight,
    bg: `${tokens.status.warning}0F`,
  },
  critical: {
    border: tokens.status.error,
    labelColor: tokens.status.errorLight,
    countColor: tokens.fg[1],
    iconColor: tokens.status.errorLight,
    bg: `${tokens.status.error}0F`,
  },
};

const SPARK_W = 80;
const SPARK_H = 34;

function sparkPath(series: number[]): { line: string; area: string } {
  if (series.length < 2) return { line: "", area: "" };
  const max = Math.max(...series, 1);
  const step = SPARK_W / (series.length - 1);
  const pts = series.map((v, i): [number, number] => {
    const x = i * step;
    const y = SPARK_H - (v / max) * (SPARK_H - 4) - 2;
    return [x, y];
  });
  const line = pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`)
    .join(" ");
  const area = `${line} L ${SPARK_W} ${SPARK_H} L 0 ${SPARK_H} Z`;
  return { line, area };
}

function Sparkline({
  series,
  color,
  slotKey,
}: {
  series: number[];
  color: string;
  slotKey: string;
}) {
  if (series.length < 2) return null;
  const { line, area } = sparkPath(series);
  const gradId = `spark-grad-${slotKey}`;
  return (
    <svg
      data-testid={`attention-slot-sparkline-${slotKey}`}
      width={SPARK_W}
      height={SPARK_H}
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      style={{ display: "block" }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AttentionSlot({ slotKey }: { slotKey: string }) {
  const { currentWorkspace } = useAuth();
  const { definition, data, severity, isLoading, isError } = useAttentionSlot(
    slotKey,
    currentWorkspace?.id ?? null,
  );
  // Always call the hook (cannot conditionally call hooks). The hook
  // internally gates on definition.sparkPath via `enabled`.
  const seriesQ = useAttentionSlotSeries(currentWorkspace?.id ?? null, slotKey);

  if (!definition) return null;
  const Icon = definition.icon;
  const tone = TONE_STYLES[severity];
  const hasSparkPath = Boolean(definition.sparkPath);

  return (
    <div
      data-testid={`attention-slot-${slotKey}`}
      data-severity={severity}
      style={{
        padding: 14,
        background: tone.bg,
        border: `1px solid ${tone.border}`,
        borderRadius: 12,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        minHeight: 124,
      }}
    >
      <div className="flex items-center gap-2">
        <Icon size={14} style={{ color: tone.iconColor }} />
        <span
          style={{
            font: '500 10px/1 var(--mono)',
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: tone.labelColor,
          }}
        >
          {definition.label}
        </span>
      </div>
      {hasSparkPath ? (
        <div
          data-testid="attention-slot-count-row"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div
            style={{
              font: '600 28px/1 var(--sans)',
              color: tone.countColor,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {isLoading ? "-" : isError ? "!" : data.count}
          </div>
          {seriesQ.data?.series && (
            <Sparkline
              series={seriesQ.data.series}
              color={definition.sparkColor ?? tokens.fg[4]}
              slotKey={slotKey}
            />
          )}
        </div>
      ) : (
        <div
          style={{
            font: '600 28px/1 var(--sans)',
            color: tone.countColor,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {isLoading ? "-" : isError ? "!" : data.count}
        </div>
      )}
      <div
        style={{
          font: '400 12px/1.4 var(--sans)',
          color: tokens.fg[4],
          flex: 1,
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {isLoading
          ? "Loading…"
          : isError
            ? "Failed to load"
            : data.count === 0
              ? slotKey === "on_track_krs" ? "No Key Results on track yet" : slotKey === "shipped_this_week" ? "Nothing shipped this week" : "All clear"
              : definition.renderPreview(data.topItem)}
      </div>
      <Link href={definition.routeOnSeeAll}>
        <span
          className="inline-flex items-center gap-1 cursor-pointer"
          style={{
            font: '500 11px/1 var(--sans)',
            color: tokens.fg[3],
            transition: "color 120ms",
          }}
        >
          See all
          <ArrowRight size={11} />
        </span>
      </Link>
    </div>
  );
}
