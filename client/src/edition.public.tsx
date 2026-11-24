/**
 * The edition seam, client side, public. The free client reaches paid code
 * only through these exports, and here they render nothing, bar the one line
 * in Settings that says what Cloud adds.
 *
 * The private repo's `client/src/edition.tsx` fills them in and is typed
 * against this file, like `server/edition.ts`. The publish job ships this
 * file as `client/src/edition.tsx`; `edition/check.sh` proves it compiles.
 */
import type { ComponentType, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { TierFeature } from "@shared/tiers";
import { BRAND } from "@shared/brand";
import { settingsCopy } from "@/lib/copy/settings";
import type { KeyResult } from "@/hooks/use-api";

export interface EditionNavItem {
  group: "overview" | "strategy" | "workspace";
  /** href of the item this one follows; null puts it first in its group. */
  after: string | null;
  label: string;
  icon: LucideIcon;
  href: string;
  /** Set on the item that shows useNavWaiting's count; names it for screen readers. */
  waitingLabel?: (count: number) => string;
  /** Listed only for a workspace whose tier includes this. */
  feature?: TierFeature;
}

/** What the viewer reached for when an upgrade prompt opened: a feature, or one more team. */
export type UpgradeReason = TierFeature | "teams";

/** The marketing site around the public pages: nav, footer, legal and waitlist links. */
export interface PublicSite {
  nav: { label: string; href: string }[];
  requestAccessHref: string;
  termsHref: string;
  privacyHref: string;
  Footer: ComponentType;
}

export interface TokenBudget {
  used: number;
  budget: number;
  usagePercent: number;
}

/** PostHog project key. The free edition sends nothing unless VITE_POSTHOG_KEY is set at build time. */
export const analyticsKey: string | undefined = import.meta.env.VITE_POSTHOG_KEY || undefined;

/** Null: no marketing site, so no waitlist, no Terms checkbox, no footer. */
export const publicSite: PublicSite | null = null;

/** Paid routes, mounted ahead of the free ones so a paid "/" or "/integrations" wins. */
export const editionRoutes: ReactNode = null;

/** Paid sidebar items, slotted in after their `after` item. */
export const editionNav: EditionNavItem[] = [];

/** Items waiting on the viewer (memory proposals), shown on the waitingLabel item. */
export function useNavWaiting(): number {
  return 0;
}

/** The Pace chat prefill for the Memory page's Discuss, or null. */
export const memoryDiscussPrefill: ((workspaceId: string, memoryId: string) => Promise<string | null>) | null = null;

// App shell: trial banner, upgrade prompt, the user menu's billing entries.
export function EditionBanners(): ReactNode {
  return null;
}
/**
 * Opens the upgrade prompt for what the viewer reached for. Null: this
 * edition sells nothing, so a control the workspace cannot use says so in
 * place instead of opening anything.
 */
export const openUpgrade: ((reason?: UpgradeReason) => void) | null = null;
/** The prompt openUpgrade opens, mounted once at the app root. */
export function UpgradePrompt(): ReactNode {
  return null;
}
export function SubscriptionMenuItem(_: { plan?: string }): ReactNode {
  return null;
}
export function UpgradeMenuItem(): ReactNode {
  return null;
}

/** The ask to join offer above the onboarding conversation. Null: self-hosted sign up closes after the first account. */
export const JoinRequestOffer: ComponentType | null = null;

/** Pace's where we left off card, on an empty /pace thread. */
export function WhereWereWe(_: { onResume: (conversationId: string) => void }): ReactNode {
  return null;
}

// Settings. Settings lists the Billing section only when BillingSettings is set.
export const BillingSettings: ComponentType | null = null;
/** Under the Settings nav. Here: the one quiet line on what Cloud adds to a self-hosted install. */
export function PlanCard(_: { tier?: string }): ReactNode {
  return (
    <p className="caption" style={{ marginTop: 16, padding: "0 8px" }} data-testid="settings-cloud-note">
      <a href={BRAND.url} target="_blank" rel="noreferrer" className="underline">
        {settingsCopy.planCard.cloudNote}
      </a>
    </p>
  );
}
export function SlackSettings(_: { workspaceId: string }): ReactNode {
  return null;
}
/** Join requests in Settings, Members, for owners and admins. Null: a self-hosted server has no domain requests. */
export const JoinRequests: ComponentType<{ workspaceId: string }> | null = null;
/** The audit log. Settings lists its section only when this is set. */
export const AuditLogSettings: ComponentType<{ workspaceId: string }> | null = null;
/** The workspace's token budget. Undefined means none applies. */
export function useTokenBudget(): TokenBudget | undefined {
  return undefined;
}

// Plans, key results and Momentum.
export function PlanForecast(_: { planId: string }): ReactNode {
  return null;
}
export function PlanDecisions(_: { planId?: string }): ReactNode {
  return null;
}
export function KrForecast(_: { keyResultId: string }): ReactNode {
  return null;
}
/** The forecast end value for a key result, or null. */
export function useKrPredictedFinal(_keyResultId: string | undefined): number | null {
  return null;
}
export function MomentumDecisions(): ReactNode {
  return null;
}

// Plans across teams. Paid: a team plan's Key Results link to the company's.
/** A Key Result picked as the one a new Key Result contributes to. */
export interface KrRef {
  id: string;
  title: string;
}
export interface ParentKrLink {
  /** True when a Key Result made here has to name one. */
  required: boolean;
  /** What to say when a required one is missing, for the Key Result titled `title`. */
  missing: (title: string) => string;
  /** The field that picks it. `title` is the new Key Result's; `compact` fits a row of a longer form. */
  Field: ComponentType<{ title: string; value: KrRef | null; onChange: (next: KrRef | null) => void; compact?: boolean }>;
  /**
   * Links the new Key Result to the one picked. With `announce`, it gives the
   * form's success toast, saying whether the link was made; without, a failed
   * link is only logged.
   */
  link: (keyResultId: string, parent: KrRef, announce?: boolean) => Promise<void>;
}
/** What the Key Result forms of a plan ask past their own fields. Null: nothing. */
export function useParentKrLink(_workspaceId: string, _teamId?: string | null): ParentKrLink | null {
  return null;
}
/** A block in the Key Result page's rail. Null: none. */
export const KrContributesTo: ComponentType<{ workspaceId: string; teamId?: string | null; keyResult: KeyResult }> | null =
  null;
/** A view of the Plans page past List and Timeline. Null: none. */
export function usePlansView(): { id: string; label: string; View: ComponentType<{ workspaceId: string }> } | null {
  return null;
}
/**
 * Rows the plan's nested table shows under a Key Result past its Initiatives,
 * each with where it lives (a column headed `label`), and the table's caption.
 * Null: none, and no such column.
 */
export function useKrRollUps(
  _workspaceId: string,
  _planId: string,
): { label: string; caption: string; rowsOf: (keyResultId: string) => { kr: KeyResult; place: string }[] } | null {
  return null;
}

// Pace narratives. Momentum and the team page fall back to a plain headline;
// the Plan and KR reads render nothing.
type PaceTier = "free" | "pro" | "pro_plus" | "enterprise";
/** Momentum's Pace headline (the page's h1), or null for the plain one. */
export const PaceHeadline: ComponentType<{ workspaceId: string; ownerFirstName: string; tier: PaceTier }> | null =
  null;
/** The team page's Pace headline, or null for the plain one. */
export function useTeamHeadline(
  _workspaceId: string | null,
  _teamId: string | null,
): { loading: boolean; text: string } | null {
  return null;
}
export function PlansPaceRead(_: { workspaceId: string; className?: string }): ReactNode {
  return null;
}
export function PlanPaceRead(_: {
  workspaceId: string;
  planId: string;
  planName: string;
  onAddKeyResult?: () => void;
  onLogCheckin?: () => void;
}): ReactNode {
  return null;
}
export function KrPaceRead(_: { workspaceId: string; planId: string; krId: string; onLogCheckin: () => void }): ReactNode {
  return null;
}

// Agent actions (proposals the user approves). Paid: the free edition proposes nothing.
export function OvernightCards(): ReactNode {
  return null;
}
export function InitiativeActions(_: { workspaceId: string; initiativeId: string }): ReactNode {
  return null;
}

/** Drift Radar's Findings and Velocity Blockers tabs, over the Blockers page. Null: Blockers stands alone. */
export const DriftTabs: ComponentType | null = null;

// Connected apps: Composio and the signals fabric beyond GitHub. Paid; the free
// edition connects GitHub, Linear and Jira natively.
/** Composio's app catalog and connect flow. False: Linear connects natively. */
export const composioApps: boolean = false;
export const PostHogProjectPicker: ComponentType<{ workspaceId: string; onSelected?: () => void }> | null = null;
export const TrackedMetricsPanel: ComponentType<{ workspaceId: string; onNavigateToAgentActions: () => void }> | null =
  null;
export const PendingSignalSuggestions: ComponentType<{ workspaceId: string }> | null = null;
/** A KR's signal links: the live source, its attribution line and the rail's Signals and Value feed blocks. */
export function useKrSignals(
  _workspaceId: string | null,
  _keyResultId: string | null,
): { sourceLabel?: string; attribution: ReactNode; rail: ReactNode } | null {
  return null;
}
