import { createKRCheckin } from "../../storage";
import { updateInitiativeInWorkspace } from "../../storage-scoped";
import { persistOnboardingStrategy } from "./persist-strategy";
import { commitOnboardingDraft } from "./commit-draft";

/**
 * Sample data for a self-hosted install: one live plan a new admin can click
 * through before writing their own, and the only way past onboarding on a
 * server with no AI key. Reached from POST /api/onboarding/sample-data.
 *
 * ponytail: every check-in is dated today, so trend charts start flat. Add
 * backdated check-ins and velocity snapshots when the sample has to show a trend.
 */

export const SAMPLE_PLAN_NAME = "Sample plan";

type InitiativeStatus = "not_started" | "in_progress" | "blocked" | "completed";

interface SampleKr {
  title: string;
  baseline: number;
  target: number;
  unit: string;
  /** Today's value. Omitted: the key result has no check-in yet. */
  now?: number;
  note?: string;
}

export const SAMPLE: {
  objectives: { title: string; description: string; keyResults: SampleKr[] }[];
  initiatives: { title: string; description: string; objective: number; status: InitiativeStatus; blockerReason?: string }[];
} = {
  objectives: [
    {
      title: "New teams reach value in their first week",
      description: "Setup is the first thing a new customer judges us on.",
      keyResults: [
        { title: "Cut median time to a first plan from 9 days to 2", baseline: 9, target: 2, unit: "days", now: 5, note: "The guided checklist is live for half of new workspaces." },
        { title: "Raise week one activation from 34% to 60%", baseline: 34, target: 60, unit: "%", now: 44, note: "Up, but slower than the plan needs." },
        { title: "40 teams finish setup without help", baseline: 0, target: 40, unit: "teams", now: 26 },
      ],
    },
    {
      title: "Grow revenue from customers who already trust us",
      description: "Expansion is cheaper than acquisition this year.",
      keyResults: [
        { title: "Lift net revenue retention from 96% to 110%", baseline: 96, target: 110, unit: "%", now: 99, note: "Two renewals slipped to next quarter." },
        { title: "Close 12 expansion deals", baseline: 0, target: 12, unit: "deals", now: 7 },
        { title: "Bring monthly churn down from 3.1% to 1.5%", baseline: 3.1, target: 1.5, unit: "%", now: 2.4 },
      ],
    },
    {
      title: "Ship reliably enough that the roadmap is believed",
      description: "Commitments other teams can plan around.",
      keyResults: [
        { title: "Deliver 8 committed roadmap items on time", baseline: 0, target: 8, unit: "items", now: 5 },
        { title: "Cut p95 API latency from 820 ms to 300 ms", baseline: 820, target: 300, unit: "ms", now: 610, note: "The queue migration is the next big step down." },
        { title: "Hold change failure rate under 10%", baseline: 22, target: 10, unit: "%" },
      ],
    },
  ],
  initiatives: [
    { title: "Guided setup checklist", description: "Walk a new workspace from sign up to a first plan.", objective: 0, status: "in_progress" },
    { title: "Import plans from a spreadsheet", description: "Most teams arrive with their goals in a sheet.", objective: 0, status: "not_started" },
    { title: "Usage alerts for account managers", description: "Flag accounts that outgrow their plan.", objective: 1, status: "in_progress" },
    { title: "Quarterly business review template", description: "One shared format for every renewal conversation.", objective: 1, status: "completed" },
    { title: "Churn interview program", description: "Talk to every customer who leaves.", objective: 1, status: "blocked", blockerReason: "Waiting on legal to approve the interview consent form." },
    { title: "Move background jobs to a queue", description: "Take slow work off the request path.", objective: 2, status: "in_progress" },
    { title: "Weekly release train", description: "A fixed cut off every week instead of ad hoc releases.", objective: 2, status: "not_started" },
  ],
};

const DAY = 24 * 60 * 60 * 1000;

export async function createSampleData(args: {
  workspaceId: string;
  userId: string;
  workspaceRole: "owner" | "admin" | "editor" | "viewer";
}): Promise<{ planId: string }> {
  const { workspaceId, userId } = args;
  const now = Date.now();

  // Half way through a 90 day plan, so each check-in below lands on a real
  // status (on track, at risk, behind) and not on "not started".
  const { plan, draftSummary } = await persistOnboardingStrategy({
    ...args,
    planStart: new Date(now - 45 * DAY),
    planEnd: new Date(now + 45 * DAY),
    data: {
      focusArea: "Sample",
      insight: "",
      objectives: SAMPLE.objectives.map((o) => ({
        title: o.title,
        description: o.description,
        keyResults: o.keyResults.map((kr) => ({
          title: kr.title,
          baseline: String(kr.baseline),
          target: String(kr.target),
          unit: kr.unit,
        })),
      })),
      initiatives: SAMPLE.initiatives.map((i) => ({
        title: i.title,
        description: i.description,
        linkedObjective: SAMPLE.objectives[i.objective].title,
      })),
    },
  });

  // createKRCheckin recomputes the key result's value, progress and status.
  for (let i = 0; i < SAMPLE.objectives.length; i++) {
    for (let j = 0; j < SAMPLE.objectives[i].keyResults.length; j++) {
      const kr = SAMPLE.objectives[i].keyResults[j];
      const keyResultId = draftSummary.objectives[i]?.keyResults[j]?.id;
      if (kr.now === undefined || !keyResultId) continue;
      await createKRCheckin({
        keyResultId,
        userId,
        previousValue: String(kr.baseline),
        newValue: String(kr.now),
        comment: kr.note,
      });
    }
  }

  // persistOnboardingStrategy skips an initiative it fails to create, so match by title.
  for (const sample of SAMPLE.initiatives) {
    const id = draftSummary.initiatives.find((d) => d.title === sample.title)?.id;
    if (!id || sample.status === "not_started") continue;
    await updateInitiativeInWorkspace(id, workspaceId, {
      status: sample.status,
      ...(sample.blockerReason ? { blockerReason: sample.blockerReason } : {}),
      ...(sample.status === "completed" ? { progressPercentage: "100" } : {}),
    });
  }

  await commitOnboardingDraft(workspaceId, plan.id, {
    name: SAMPLE_PLAN_NAME,
    description: "Sample data to explore with. Delete this plan once you have your own.",
  });
  return { planId: plan.id };
}
