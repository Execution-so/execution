// Load .env before importing server/db so DATABASE_URL is populated.
// Vitest does not auto-load .env, and the project's pg Pool reads
// process.env.DATABASE_URL at module load time.
import 'dotenv/config';
import { describe, it, expect, beforeEach } from 'vitest';
// Bypass the vitest db-stub alias by using a path that does not literally
// match the alias keys ("../db" / "./db"). See vitest.config.ts comment.
import { db } from '../../../server/db';
import {
  workspaces,
  users,
  teams,
  plans,
  objectives,
  keyResults,
  initiatives,
  initiativeKrLinks,
  driftFindings,
} from '../../../shared/schema';
import { eq } from 'drizzle-orm';
import { getPaceNudges } from './pace-nudges';

const ws = 'ws-test-nudges';
const u = 'u-test-nudges';
const teamA = 't-test-nudges-a';
const teamB = 't-test-nudges-b';

// Tomorrow's date helper — drift findings need periodStart/periodEnd dates,
// and the unique index is on (workspaceId, initiativeId, periodStart) so we
// reuse the same period across the test fixtures (no real-day dependence).
const PERIOD_START = '2026-05-01';
const PERIOD_END = '2026-05-08';

async function cleanup() {
  // FK-respecting teardown: leaf rows first.
  await db.delete(driftFindings).where(eq(driftFindings.workspaceId, ws));
  // initiativeKrLinks → initiatives + keyResults will cascade with their parents.
  await db.delete(initiatives).where(eq(initiatives.workspaceId, ws));
  // keyResults → objectives → plans cascade chain
  await db.delete(plans).where(eq(plans.workspaceId, ws));
  await db.delete(teams).where(eq(teams.workspaceId, ws));
  await db.delete(workspaces).where(eq(workspaces.id, ws));
  await db.delete(users).where(eq(users.id, u));
}

describe('getPaceNudges', () => {
  beforeEach(async () => {
    await cleanup();
    await db.insert(workspaces).values({ id: ws, name: 'W', slug: 'w-nudges' });
    await db.insert(users).values({ id: u, email: 'u@nudges.test', fullName: 'U' });
  });

  it('returns empty list when no drift findings exist', async () => {
    const out = await getPaceNudges({ workspaceId: ws });
    expect(out.nudges).toEqual([]);
  });

  it('returns top drift findings sorted by severity then recency', async () => {
    // Three findings of varying severity. high > medium > low in severity rank;
    // within the same severity, more-recently-computed findings come first.
    const olderHigh = new Date(Date.now() - 5 * 3600_000); // 5h ago
    const newerHigh = new Date(Date.now() - 1 * 3600_000); // 1h ago

    // Insert in scrambled order to prove sort is by data, not insertion order.
    await db.insert(driftFindings).values([
      {
        id: 'df-low',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '40.00',
        severity: 'low',
        signalBreakdown: {},
        signalAgreementCount: 1,
        claim: 'low-claim',
        suggestedAction: null,
        status: 'new',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        computedAt: new Date(),
      },
      {
        id: 'df-high-older',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '90.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 3,
        claim: 'high-older-claim',
        suggestedAction: null,
        status: 'new',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        computedAt: olderHigh,
      },
      {
        id: 'df-medium',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '60.00',
        severity: 'medium',
        signalBreakdown: {},
        signalAgreementCount: 2,
        claim: 'medium-claim',
        suggestedAction: null,
        status: 'new',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        computedAt: new Date(),
      },
      {
        id: 'df-high-newer',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '85.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 3,
        claim: 'high-newer-claim',
        suggestedAction: null,
        status: 'new',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        computedAt: newerHigh,
      },
    ]);

    const out = await getPaceNudges({ workspaceId: ws });
    expect(out.nudges.length).toBe(4);

    // Severity order: red (high) first, then amber (medium), then violet (low).
    expect(out.nudges.map((n) => n.severity)).toEqual([
      'red',
      'red',
      'amber',
      'violet',
    ]);

    // Within the two high findings, the newer one comes first.
    expect(out.nudges[0].id).toBe('df-high-newer');
    expect(out.nudges[1].id).toBe('df-high-older');

    // Output shape sanity checks
    const top = out.nudges[0];
    expect(top.text).toBe('high-newer-claim');
    expect(top.entityType).toBe('driftFinding');
    expect(top.entityId).toBe('df-high-newer');
    expect(top.when).toMatch(/^\d+(m|h|d)\s+ago$/);
    expect(top.createdAt).toBeInstanceOf(Date);
  });

  it('excludes resolved, accepted, and currently-snoozed findings', async () => {
    const future = new Date(Date.now() + 24 * 3600_000);
    const past = new Date(Date.now() - 24 * 3600_000);
    await db.insert(driftFindings).values([
      {
        id: 'df-open',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '90.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 3,
        claim: 'open-claim',
        status: 'new',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
      },
      {
        id: 'df-resolved',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '90.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 3,
        claim: 'resolved-claim',
        status: 'resolved',
        periodStart: '2026-04-24', // different periodStart to avoid unique constraint
        periodEnd: PERIOD_END,
      },
      {
        id: 'df-accepted',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '90.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 3,
        claim: 'accepted-claim',
        status: 'accepted',
        periodStart: '2026-04-17',
        periodEnd: PERIOD_END,
      },
      {
        id: 'df-snoozed-active',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '90.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 3,
        claim: 'snoozed-active-claim',
        status: 'snoozed',
        snoozedUntil: future,
        periodStart: '2026-04-10',
        periodEnd: PERIOD_END,
      },
      {
        id: 'df-snoozed-expired',
        workspaceId: ws,
        initiativeId: null,
        driftScore: '90.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 3,
        claim: 'snoozed-expired-claim',
        status: 'snoozed',
        snoozedUntil: past, // expired snooze → treated as open
        periodStart: '2026-04-03',
        periodEnd: PERIOD_END,
      },
    ]);

    const out = await getPaceNudges({ workspaceId: ws });
    const ids = out.nudges.map((n) => n.id).sort();
    expect(ids).toEqual(['df-open', 'df-snoozed-expired']);
  });

  it('filters by teamId via initiative → KR → objective → plan.teamId chain', async () => {
    // Build two teams + a full plan/objective/KR/initiative chain for each.
    await db.insert(teams).values([
      { id: teamA, workspaceId: ws, name: 'TeamA' },
      { id: teamB, workspaceId: ws, name: 'TeamB' },
    ]);
    await db.insert(plans).values([
      {
        id: 'plan-a',
        workspaceId: ws,
        teamId: teamA,
        name: 'PlanA',
        ownerId: u,
        timePeriodStart: '2026-04-01',
        timePeriodEnd: '2026-06-30',
      },
      {
        id: 'plan-b',
        workspaceId: ws,
        teamId: teamB,
        name: 'PlanB',
        ownerId: u,
        timePeriodStart: '2026-04-01',
        timePeriodEnd: '2026-06-30',
      },
    ]);
    await db.insert(objectives).values([
      { id: 'obj-a', planId: 'plan-a', title: 'O-A' },
      { id: 'obj-b', planId: 'plan-b', title: 'O-B' },
    ]);
    await db.insert(keyResults).values([
      { id: 'kr-a', objectiveId: 'obj-a', title: 'KR-A', ownerId: u },
      { id: 'kr-b', objectiveId: 'obj-b', title: 'KR-B', ownerId: u },
    ]);
    await db.insert(initiatives).values([
      {
        id: 'init-a',
        workspaceId: ws,
        teamId: teamA,
        title: 'Init A',
        ownerId: u,
        startDate: '2026-04-01',
        endDate: '2026-06-30',
      },
      {
        id: 'init-b',
        workspaceId: ws,
        teamId: teamB,
        title: 'Init B',
        ownerId: u,
        startDate: '2026-04-01',
        endDate: '2026-06-30',
      },
    ]);
    await db.insert(initiativeKrLinks).values([
      { initiativeId: 'init-a', keyResultId: 'kr-a' },
      { initiativeId: 'init-b', keyResultId: 'kr-b' },
    ]);
    await db.insert(driftFindings).values([
      {
        id: 'df-team-a',
        workspaceId: ws,
        initiativeId: 'init-a',
        driftScore: '80.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 2,
        claim: 'team-a-claim',
        status: 'new',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
      },
      {
        id: 'df-team-b',
        workspaceId: ws,
        initiativeId: 'init-b',
        driftScore: '80.00',
        severity: 'high',
        signalBreakdown: {},
        signalAgreementCount: 2,
        claim: 'team-b-claim',
        status: 'new',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
      },
    ]);

    const outA = await getPaceNudges({ workspaceId: ws, teamId: teamA });
    expect(outA.nudges.map((n) => n.id)).toEqual(['df-team-a']);

    const outB = await getPaceNudges({ workspaceId: ws, teamId: teamB });
    expect(outB.nudges.map((n) => n.id)).toEqual(['df-team-b']);

    // Without teamId filter, both findings come back.
    const outAll = await getPaceNudges({ workspaceId: ws });
    expect(outAll.nudges.map((n) => n.id).sort()).toEqual([
      'df-team-a',
      'df-team-b',
    ]);
  });

  it('respects the limit parameter', async () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({
      id: `df-many-${i}`,
      workspaceId: ws,
      initiativeId: null,
      driftScore: (80 - i).toString() + '.00',
      severity: 'high' as const,
      signalBreakdown: {},
      signalAgreementCount: 2,
      claim: `claim-${i}`,
      status: 'new' as const,
      // Different periodStart per row to avoid the unique-period constraint
      // collisions with initiativeId=null (NULL doesn't dedupe in the index
      // because PG treats NULL as distinct, but be explicit anyway).
      periodStart: `2026-0${1 + (i % 5)}-0${1 + (i % 5)}`,
      periodEnd: PERIOD_END,
    }));
    await db.insert(driftFindings).values(rows);

    const out = await getPaceNudges({ workspaceId: ws, limit: 3 });
    expect(out.nudges.length).toBe(3);
  });
});
