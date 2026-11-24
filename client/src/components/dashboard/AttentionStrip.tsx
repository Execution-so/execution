import { useState } from "react";
import { Settings2 } from "lucide-react";
import { useDashboardPrefs } from "@/hooks/use-dashboard-prefs";
import { useDensity } from "@/hooks/use-density";
import { parseSlotPref } from "@/components/dashboard/attention-slot-registry";
import { useAuth } from "@/context/AuthContext";
import { AttentionSlot } from "@/components/dashboard/AttentionSlot";
import { AttentionSlotPicker } from "@/components/dashboard/AttentionSlotPicker";
import { tokens } from "@/lib/design-tokens";
import { commonCopy } from "@/lib/copy/common";

/**
 * "Needs your attention" strip. Cross-screen pattern (D2): every redesigned
 * screen with urgent items > 0 SHOULD render an `<AttentionStrip>` above
 * the fold. The component is registry-driven (`attention-slot-registry.ts`)
 * so adding screen-specific slot types (drifting_plans, blocked_initiatives,
 * past_due_bars, etc.) is a registry extension - never a fork of this file.
 *
 * Visual chrome here matches the v2 StatCard spec - the inner tile rendering
 * lives in AttentionSlot. Don't move tile chrome up; AttentionSlot owns its
 * own shape so the slot-picker preview stays consistent.
 *
 * T11 note: spec 6a's "no attention items: the strip says 'Nothing needs you
 * this week.'" was scoped OUT here - each slot's severity is computed inside
 * `AttentionSlot` itself (its own `useAttentionSlot` query), so an aggregate
 * check at this level means duplicating that data-fetch 4x here too. That
 * broke `density-application.test.tsx`'s isolation model (it mocks
 * `AttentionSlot` away and renders `<AttentionStrip>` with no QueryClient /
 * AuthProvider - a real fetch hook here has nowhere to run). Lifting severity
 * out of `AttentionSlot` via a callback prop is the clean fix; left for a
 * follow-up since it touches AttentionSlot's own tested API.
 */
export function AttentionStrip() {
  const { dashboardAttentionSlots } = useDashboardPrefs();
  const { currentWorkspace } = useAuth();
  const density = useDensity();
  const slots = parseSlotPref(dashboardAttentionSlots, currentWorkspace?.features);
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <section
      aria-label="Needs your attention"
      data-testid="attention-strip"
      className="mb-6"
    >
      <div className="flex items-center justify-between mb-3">
        <span
          style={{
            font: '500 11px/1 "JetBrains Mono", ui-monospace, monospace',
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: tokens.fg[4],
          }}
        >
          {commonCopy.attention.sectionLabel}
        </span>
        <button
          type="button"
          aria-label="Customize attention slots"
          onClick={() => setPickerOpen(true)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 26,
            height: 26,
            borderRadius: 6,
            border: `1px solid ${tokens.border.default}`,
            background: tokens.bg.surface,
            color: tokens.fg[4],
            cursor: "pointer",
          }}
        >
          <Settings2 size={13} />
        </button>
      </div>
      <div
        data-testid="attention-row"
        className="grid grid-cols-2 md:grid-cols-4"
        style={{ gap: density.cardStackGap }}
      >
        {slots.map((key) => (
          <AttentionSlot key={key} slotKey={key} />
        ))}
      </div>
      <AttentionSlotPicker open={pickerOpen} onOpenChange={setPickerOpen} />
    </section>
  );
}
