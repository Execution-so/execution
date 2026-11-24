import {
  getDefaultTeam,
  getWorkspacePlans,
  deleteOnboardingDraftPlan,
  createPlan,
  createObjective,
  createKeyResult,
  createKRCheckin,
  createInitiative,
  linkInitiativeToKR,
  findOrCreateTeamByName,
  addUserToTeam,
  setUserPrimaryTeam,
  updateUser,
} from "../../storage";
import { resolveDefaultTeamId, TeamAccessError } from "../teams/team-access";
import { canAddTeam } from "../billing/tier-guard";
import type { LegacyStrategyPayload } from "../pace/strategy-generation-runner";
import { ONBOARDING_PLAN_NAMES, planWindowMonths } from "@shared/onboarding";
import type { MetricRead } from "@shared/onboarding-signals";

export interface PersistStrategyArgs {
  workspaceId: string;
  userId: string;
  workspaceRole: "owner" | "admin" | "editor" | "viewer";
  data: LegacyStrategyPayload;
  planStart: Date;
  planEnd: Date;
  okrScope?: "company" | "team" | null;
  teamName?: string | null;
  userRole?: string | null;
}

export interface DraftSummaryKR {
  id: string;
  title: string;
  target: string;
  baseline: string | null;
  baselineFrom: string | null;
  unit: string;
  orderIndex: number;
}

export interface DraftSummaryObjective {
  id: string;
  title: string;
  description: string;
  orderIndex: number;
  keyResults: DraftSummaryKR[];
}

export interface DraftSummaryInitiative {
  id: string;
  title: string;
  linkedObjectiveTitle: string;
}

export interface DraftSummary {
  planId: string;
  planName: string;
  timePeriodStart: string;
  timePeriodEnd: string;
  createdAt: string;
  focusArea: string;
  insight: string;
  objectives: DraftSummaryObjective[];
  initiatives: DraftSummaryInitiative[];
  teamScope: { teamName: string } | null;
}

export interface PersistStrategyResult {
  plan: { id: string; name: string };
  draftSummary: DraftSummary;
}

// For the target only: a baseline arrives decided (a read, the user's number,
// or null) and is written as it is.
function parseNumeric(val: string | number | undefined): string {
  if (val === undefined || val === null) return "0";
  const str = String(val).replace(/[^0-9.-]/g, "");
  return str || "0";
}

const TOOL_LABELS: Record<string, string> = { posthog: "PostHog" };
const toolLabel = (tool: string) => TOOL_LABELS[tool] ?? tool.charAt(0).toUpperCase() + tool.slice(1);

/** The check-in comment that records where a read baseline came from, built by code. */
function readComment(read: MetricRead): string {
  const at = new Date(read.readAt).toISOString();
  return `Baseline read from ${toolLabel(read.tool)} (${read.label}) on ${at.slice(0, 10)} at ${at.slice(11, 16)} UTC.`;
}

export async function persistOnboardingStrategy(
  args: PersistStrategyArgs,
): Promise<PersistStrategyResult> {
  const { workspaceId, userId, workspaceRole, data, planStart, planEnd, okrScope, teamName, userRole } = args;
  // The creator's draft is the owner's alone. Anyone else would replace it
  // and could make themselves lead of an existing team below, so the refusal
  // comes before any write.
  if (workspaceRole !== "owner") {
    throw Object.assign(new Error("Only the workspace owner can set up its strategy."), { code: "not_owner" });
  }
  const now = new Date();
  const LEGACY_PLAN_NAME = `${now.getFullYear()} Annual Strategy`;
  // The name follows the window, so a three month plan is never saved as a
  // twelve month one.
  const planName =
    planWindowMonths(planStart, planEnd) <= 3 ? ONBOARDING_PLAN_NAMES.quarter : ONBOARDING_PLAN_NAMES.year;

  // Persist the user's role/title (independent of the draft lifecycle).
  if (userRole && userRole.trim()) {
    await updateUser(userId, { jobTitle: userRole.trim() });
  }

  // Resolve the team this onboarding's plan + initiatives belong to.
  // team scope → find-or-create the named team, make the user its lead + primary.
  // company / unset → the default Company team (unchanged behavior).
  let targetTeamId: string | undefined;
  let teamScope: { teamName: string } | null = null;
  if (okrScope === "team" && teamName && teamName.trim()) {
    // One team on Free and on a self-hosted install: with no room for another,
    // this answers the default team and the plan takes company semantics below.
    const team = await findOrCreateTeamByName(workspaceId, teamName.trim(), () => canAddTeam(workspaceId));
    if (team.isDefault) {
      // The stated "team" IS the workspace default (e.g. "Company") — company semantics.
      // Do NOT assign lead/primary; leave teamScope null (matches getDraftOnboardingPlanForWorkspace).
      targetTeamId = team.id;
    } else {
      await addUserToTeam({ userId, teamId: team.id, role: "lead" });
      await setUserPrimaryTeam(userId, workspaceId, team.id);
      targetTeamId = team.id;
      teamScope = { teamName: team.name };
    }
  } else {
    targetTeamId = (await getDefaultTeam(workspaceId))?.id;
  }

  // 1. Delete any existing onboarding-generated DRAFT plan (handles refinement
  //    re-runs). Matching is by name, so deleteOnboardingDraftPlan's status
  //    guard is what keeps an adopted plan with the same name alive. Every
  //    onboarding name is matched, whatever this run is saved as: a quarter
  //    draft replaces a year draft and the other way round.
  const onboardingNames: string[] = [...Object.values(ONBOARDING_PLAN_NAMES), LEGACY_PLAN_NAME];
  const existingPlans = await getWorkspacePlans(workspaceId);
  const existingOnboardingPlans = existingPlans.filter((p: any) => onboardingNames.includes(p.name));
  for (const oldPlan of existingOnboardingPlans) {
    const deleted = await deleteOnboardingDraftPlan(oldPlan.id);
    console.log(
      deleted
        ? `[persist-strategy] Deleted draft onboarding plan ${oldPlan.id} for refinement`
        : `[persist-strategy] Kept non-draft plan ${oldPlan.id} named like an onboarding plan`,
    );
  }

  // 2. Create the Plan (container for OKRs)
  // status omitted — relies on schema default 'draft' (Phase 2 invariant)
  console.log("[persist-strategy] Creating plan...");
  const plan = await createPlan({
    workspaceId,
    name: planName,
    description: `AI-generated strategy framework. Focus: ${data.focusArea || "Growth"}`,
    ownerId: userId,
    teamId: targetTeamId,
    timePeriodStart: planStart.toISOString().split("T")[0],
    timePeriodEnd: planEnd.toISOString().split("T")[0],
  });
  console.log("[persist-strategy] Plan created:", plan.id);

  // Map to store first KR ID per objective title for initiative linking
  const objectiveFirstKrId: Record<string, string> = {};

  // Draft summary arrays — built in-place as entities are persisted,
  // then returned so the orchestrator can seed the React Query cache.
  const draftObjectives: DraftSummaryObjective[] = [];
  const draftInitiatives: DraftSummaryInitiative[] = [];

  // 3. Create Objectives and Key Results
  for (let i = 0; i < (data.objectives || []).length; i++) {
    const objData = data.objectives[i];

    const objective = await createObjective({
      planId: plan.id,
      title: objData.title,
      description: objData.description || "",
      ownerId: userId,
      orderIndex: i,
    });

    // Accumulate persisted KRs for the draft summary
    const draftKeyResults: DraftSummaryKR[] = [];

    // Create Key Results for this objective
    for (let j = 0; j < (objData.keyResults || []).length; j++) {
      const krData = objData.keyResults[j];

      const kr = await createKeyResult({
        objectiveId: objective.id,
        title: krData.title,
        description: "",
        ownerId: userId,
        target: parseNumeric(krData.target),
        baseline: krData.baseline,
        currentValue: krData.baseline,
        unit: krData.unit || "",
        orderIndex: j,
        ...(krData.read && { dataSource: krData.read.tool }),
      });

      // A read baseline gets one automated check-in: it records the metric and
      // the time, and goes with the Key Result when the draft is replaced. The
      // explicit status keeps a brand new Key Result from opening as behind.
      if (krData.read && krData.baseline !== null) {
        await createKRCheckin({
          keyResultId: kr.id,
          userId,
          previousValue: null,
          newValue: krData.baseline,
          isAutomated: true,
          status: "not_started",
          comment: readComment(krData.read),
        });
      }

      // Store first KR for each objective for initiative linking
      if (j === 0) {
        objectiveFirstKrId[objData.title] = kr.id;
      }

      draftKeyResults.push({
        id: kr.id,
        title: krData.title,
        target: parseNumeric(krData.target),
        baseline: krData.baseline,
        baselineFrom: krData.read?.tool ?? null,
        unit: krData.unit || "",
        orderIndex: j,
      });
    }

    draftObjectives.push({
      id: objective.id,
      title: objData.title,
      description: objData.description || "",
      orderIndex: i,
      keyResults: draftKeyResults,
    });
  }

  // 4. Create Initiatives
  // Per-initiative dates come from legacy/refine payloads that include startDate/endDate
  // fields. New-style 4-step-frame drafts emit no initiatives, so this section is a
  // no-op for them. Fall back to today / today+90 when dates are absent.
  const fallbackInitiativeStartDate = now.toISOString().split("T")[0];
  const fallbackInitiativeEndDate = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];

  const initiativesToCreate = data.initiatives || [];

  // Initiatives belong to the same team as the plan. Resolve the team ONLY
  // when there are initiatives to create — new-style drafts (4-step frame)
  // generate none, and the company-scope resolution can throw TEAM_REQUIRED
  // for multi-team users: a generation-killing error with zero benefit when
  // the list is empty. Capability is retained for legacy drafts + refine.
  if (initiativesToCreate.length > 0) {
    let onboardingInitTeamId: string;
    if (okrScope === "team" && targetTeamId) {
      onboardingInitTeamId = targetTeamId;
    } else {
      try {
        onboardingInitTeamId = await resolveDefaultTeamId(userId, workspaceId, workspaceRole);
      } catch (err) {
        if (err instanceof TeamAccessError && err.code === "TEAM_REQUIRED") {
          throw new Error(
            "I can't create these initiatives because you're a member of multiple teams. Please tell me which team these should go under.",
          );
        }
        if (err instanceof TeamAccessError && err.code === "NO_COMPANY_TEAM") {
          throw new Error(
            "I can't create initiatives — your workspace is missing a default Company team. Please contact your workspace admin.",
          );
        }
        throw err;
      }
    }

    let initiativesCreated = 0;
    for (let i = 0; i < initiativesToCreate.length; i++) {
      const initData = initiativesToCreate[i];

      try {
        const initiative = await createInitiative({
          workspaceId,
          teamId: onboardingInitTeamId,
          title: initData.title,
          description: initData.description || "",
          ownerId: userId,
          status: "not_started",
          startDate: initData.startDate || fallbackInitiativeStartDate,
          endDate: initData.endDate || fallbackInitiativeEndDate,
        });
        initiativesCreated++;

        draftInitiatives.push({
          id: initiative.id,
          title: initData.title,
          linkedObjectiveTitle: initData.linkedObjective ?? "",
        });

        // Link initiative to the first KR of its linked objective
        const linkedObjTitle = initData.linkedObjective;
        if (linkedObjTitle && objectiveFirstKrId[linkedObjTitle]) {
          try {
            await linkInitiativeToKR(initiative.id, objectiveFirstKrId[linkedObjTitle]);
          } catch (linkError) {
            console.warn("[persist-strategy] Failed to link initiative to KR:", linkError);
          }
        } else {
          console.warn(
            "[persist-strategy] No matching objective for initiative link:",
            linkedObjTitle,
            "Available:",
            Object.keys(objectiveFirstKrId),
          );
        }
      } catch (initError) {
        console.error(
          "[persist-strategy] Failed to create initiative:",
          initData.title,
          initError,
        );
      }
    }
    console.log(
      `[persist-strategy] Created ${initiativesCreated}/${initiativesToCreate.length} initiatives`,
    );
  }

  return {
    plan: { id: plan.id, name: plan.name },
    draftSummary: {
      planId: plan.id,
      planName: plan.name,
      timePeriodStart: planStart.toISOString().split("T")[0],
      timePeriodEnd: planEnd.toISOString().split("T")[0],
      createdAt:
        plan.createdAt instanceof Date
          ? plan.createdAt.toISOString()
          : new Date().toISOString(),
      focusArea: data.focusArea || "Growth",
      insight: data.insight || "", // NOT persisted; seed-only on first paint
      objectives: draftObjectives,
      initiatives: draftInitiatives,
      teamScope,
    },
  };
}
