import type { ReactNode } from "react";
import { format, isPast, differenceInDays } from "date-fns";
import { MoreHorizontal, Calendar, ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { Pill } from "@/components/shared/Atoms";
import { AssigneeAvatarStack } from "./AssigneeAvatarStack";
import { TopbarSlot } from "@/components/shell/TopbarSlot";
import { tokens } from "@/lib/design-tokens";
import {
  initiativeStatusTone,
  initiativeStatusLabel,
  type InitiativeStatusEnum,
} from "@/lib/initiative-status-tone";
import { parseDateOnly } from "@/lib/date-only";

interface Props {
  initiative: {
    id: string;
    title: string;
    description: string | null;
    status: InitiativeStatusEnum;
    endDate: string;
    blockerReason: string | null;
  };
  /** The hero shows only the Key Result's title; its values live in the rail. */
  kr: { id: string; title: string } | null;
  owner: { id: string; fullName: string; avatarUrl: string | null } | null;
  assignees: Array<{ userId: string; fullName: string; avatarUrl: string | null }>;
  onOpenAssigneePicker: () => void;
  onOpenOwnerPopover: () => void;
  onOpenKrSlideOver: () => void;
  onOpenKebab: () => void;
  /**
   * Optional drift indicator rendered next to the status pill. Kept as a
   * render prop (rather than baking the data fetch into Hero) so this
   * component stays purely presentational.
   */
  driftPill?: ReactNode;
}

function dueChipState(endDate: string): "overdue" | "soon" | "later" {
  const due = parseDateOnly(endDate);
  if (isPast(due)) return "overdue";
  if (differenceInDays(due, new Date()) <= 7) return "soon";
  return "later";
}

function dueChipColor(state: "overdue" | "soon" | "later") {
  if (state === "overdue") return { bg: tokens.status.tonalBg.red, fg: tokens.status.errorLight, border: tokens.status.tonalBorder.red };
  if (state === "soon") return { bg: tokens.status.tonalBg.amber, fg: tokens.status.warningLight, border: tokens.status.tonalBorder.amber };
  return { bg: tokens.bg.subtle, fg: tokens.fg[4], border: tokens.border.default };
}

export function InitiativeHero(props: Props) {
  const { initiative, kr, owner, assignees } = props;
  const dueState = dueChipState(initiative.endDate);
  const dueColors = dueChipColor(dueState);
  const isBlocked = initiative.status === "blocked";

  return (
    <>
      <TopbarSlot>
        <div className="flex items-center gap-2 text-sm min-w-0" style={{ color: tokens.fg[4] }}>
          <Link href="/initiatives" className="hover:underline shrink-0">Initiatives</Link>
          <ChevronRight size={14} className="shrink-0" />
          <span className="truncate" style={{ color: tokens.fg[1] }}>{initiative.title}</span>
        </div>
      </TopbarSlot>
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex-1 min-w-0">
        <h1
          className="line-clamp-2"
          style={{ font: "600 24px/1.3 Inter, system-ui, sans-serif", color: tokens.fg[1] }}
        >
          {initiative.title}
        </h1>

        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <Pill
            tone={initiativeStatusTone(initiative.status)}
            data-testid="initiative-status-pill"
          >
            {initiativeStatusLabel(initiative.status)}
          </Pill>

          {props.driftPill}

          {isBlocked && initiative.blockerReason && (
            <span
              data-testid="initiative-blocker-chip"
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "4px 10px",
                background: tokens.bg.subtle,
                borderLeft: `2px solid ${tokens.accent.violetLight}`,
                borderRadius: 4,
                fontSize: 12,
                color: tokens.fg[3],
              }}
            >
              <span
                style={{
                  font: '600 9px/1 "JetBrains Mono", monospace',
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  color: tokens.accent.violetLight,
                  marginRight: 6,
                }}
              >
                Blocker
              </span>
              {initiative.blockerReason}
            </span>
          )}

          {kr && (
            <button
              type="button"
              onClick={props.onOpenKrSlideOver}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.default}`,
                color: tokens.fg[4],
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              <span aria-hidden="true">▸</span> KR: {kr.title}
            </button>
          )}

          <span
            data-testid="initiative-due-chip"
            data-state={dueState}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 10px",
              background: dueColors.bg,
              border: `1px solid ${dueColors.border}`,
              borderRadius: 6,
              color: dueColors.fg,
              fontSize: 12,
            }}
          >
            <Calendar size={12} />
            Due {format(parseDateOnly(initiative.endDate), "MMM d")}
          </span>

          <button
            type="button"
            data-testid="initiative-avatar-stack"
            onClick={props.onOpenAssigneePicker}
            style={{ background: "transparent", border: 0, cursor: "pointer" }}
          >
            <AssigneeAvatarStack assignees={assignees} />
          </button>
        </div>

        {owner && (
          <div className="mt-2 text-xs flex items-center gap-2" style={{ color: tokens.fg[4] }}>
            <button
              type="button"
              onClick={props.onOpenOwnerPopover}
              className="inline-flex items-center gap-1.5 hover:text-foreground"
              style={{ background: "transparent", border: 0, color: "inherit", cursor: "pointer" }}
            >
              Owner: {owner.fullName}
            </button>
          </div>
        )}

        {initiative.description && initiative.description.trim() && (
          <p
            data-testid="initiative-description"
            className="mt-3 whitespace-pre-wrap"
            style={{
              font: "400 14px/1.55 Inter, system-ui, sans-serif",
              color: tokens.fg[3],
              maxWidth: "70ch",
            }}
          >
            {initiative.description}
          </p>
        )}
        </div>

        <button
          type="button"
          aria-label="More options"
          onClick={props.onOpenKebab}
          className="shrink-0 p-2 rounded hover:bg-muted"
          style={{ color: tokens.fg[4] }}
        >
          <MoreHorizontal size={18} />
        </button>
      </div>
    </>
  );
}
