// The first mock sends the db stub back to Postgres, so buildTelemetryPing's
// one query runs against a real database (see the alias note in
// vitest.config.ts). Everything else here is pure.
import "dotenv/config";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";

vi.mock("./dashboard/__mocks__/db-stub", () => import("../../server/db"));

import { randomUUID } from "crypto";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../../server/db";
import { PACE_SYSTEM_USER_ID, seedPaceSystemUser } from "../scripts/seed-pace-system-user";
import { BRAND } from "@shared/brand";
import { users, workspaces } from "@shared/schema";
import { telemetryPingSchema, type TelemetryPing } from "@shared/telemetry";
import {
  buildTelemetryPing,
  installIdFor,
  sendTelemetryPing,
  startTelemetry,
  telemetryEnabled,
  type PingOutcome,
} from "./telemetry";

const ping: TelemetryPing = {
  installId: installIdFor("ws-1"),
  version: "1.0.0",
  counts: {
    workspaces: 1,
    users: 2,
    plans: 1,
    keyResults: 3,
    initiatives: 2,
    checkins: 5,
    paceMessages: 8,
    githubInstallations: 1,
    linearConnections: 1,
    jiraConnections: 0,
  },
};
const selfHosted = { SELF_HOSTED: "true" } as NodeJS.ProcessEnv;

describe("telemetryEnabled", () => {
  // fails_when=Cloud pings itself, or the off switch stops working
  it("is on for a self-hosted install and off everywhere else", () => {
    expect(telemetryEnabled(selfHosted)).toBe(true);
    expect(telemetryEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(telemetryEnabled({ ...selfHosted, TELEMETRY_DISABLED: "true" })).toBe(false);
    expect(telemetryEnabled({ ...selfHosted, DO_NOT_TRACK: "1" })).toBe(false);
  });
});

describe("installIdFor", () => {
  it("is a stable sha256 that does not carry the workspace id", () => {
    const id = installIdFor("0b6f8f0e-1111-4222-8333-444455556666");
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(id).toBe(installIdFor("0b6f8f0e-1111-4222-8333-444455556666"));
    expect(id).not.toBe(installIdFor("another-workspace"));
    expect(id).not.toContain("0b6f8f0e");
  });
});

describe("sendTelemetryPing", () => {
  const build = async () => ping;

  // fails_when=an install that turned telemetry off still calls out
  it("sends nothing and reads nothing when it is off", async () => {
    const fetchSpy = vi.fn();
    const buildSpy = vi.fn(build);
    const env = { ...selfHosted, TELEMETRY_DISABLED: "true" };
    expect(await sendTelemetryPing({ env, fetch: fetchSpy as any, build: buildSpy })).toBe("off");
    expect(await sendTelemetryPing({ env: {} as NodeJS.ProcessEnv, fetch: fetchSpy as any, build: buildSpy })).toBe("off");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(buildSpy).not.toHaveBeenCalled();
  });

  it("posts exactly the ping, as JSON, to the configured address", async () => {
    const fetchSpy = vi.fn(async () => new Response(null, { status: 204 }));
    const env = { ...selfHosted, TELEMETRY_URL: "http://collector.test/ping" };
    expect(await sendTelemetryPing({ env, fetch: fetchSpy as any, build })).toBe("sent");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://collector.test/ping");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(ping);
  });

  it("defaults to the Cloud address", async () => {
    const fetchSpy = vi.fn(async () => new Response(null, { status: 204 }));
    await sendTelemetryPing({ env: selfHosted, fetch: fetchSpy as any, build });
    expect((fetchSpy.mock.calls[0] as unknown as [string])[0]).toBe(`${BRAND.url}/api/telemetry/ping`);
  });

  it("says none when the install has no workspace yet, without calling out", async () => {
    const fetchSpy = vi.fn();
    expect(await sendTelemetryPing({ env: selfHosted, fetch: fetchSpy as any, build: async () => null })).toBe("none");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // fails_when=a server with no route out crashes or logs an unhandled rejection daily
  it("never throws: a refused or failed request is just failed", async () => {
    const refused = vi.fn(async () => new Response(null, { status: 500 }));
    const offline = vi.fn(async () => {
      throw new Error("ENOTFOUND");
    });
    expect(await sendTelemetryPing({ env: selfHosted, fetch: refused as any, build })).toBe("failed");
    expect(await sendTelemetryPing({ env: selfHosted, fetch: offline as any, build })).toBe("failed");
    expect(
      await sendTelemetryPing({
        env: selfHosted,
        fetch: refused as any,
        build: async () => {
          throw new Error("database is down");
        },
      }),
    ).toBe("failed");
  });
});

describe("startTelemetry", () => {
  const HOUR = 60 * 60 * 1000;

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  // fails_when=an install calls out more than once a day, or never looks again after the first sign up
  it("waits ten minutes, looks again hourly until there is something to send, then pings daily", async () => {
    vi.useFakeTimers();
    vi.stubEnv("SELF_HOSTED", "true");
    vi.stubEnv("TELEMETRY_DISABLED", "");
    vi.stubEnv("DO_NOT_TRACK", "");
    const outcomes: PingOutcome[] = ["none", "sent", "failed"];
    const send = vi.fn(async () => outcomes.shift() ?? "sent");
    const log = vi.fn();

    startTelemetry(log, send);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("TELEMETRY_DISABLED=true"), "telemetry");

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 - 1);
    expect(send).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(1); // none: no workspace yet
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(send).toHaveBeenCalledTimes(2); // sent
    await vi.advanceTimersByTimeAsync(23 * HOUR);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(send).toHaveBeenCalledTimes(3); // failed: still waits a day
    await vi.advanceTimersByTimeAsync(23 * HOUR);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("schedules nothing on Cloud, or when turned off", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const log = vi.fn();
    vi.stubEnv("SELF_HOSTED", "");
    startTelemetry(log, send as any);
    vi.stubEnv("SELF_HOSTED", "true");
    vi.stubEnv("TELEMETRY_DISABLED", "true");
    startTelemetry(log, send as any);
    expect(log).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("buildTelemetryPing, against the database", () => {
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const email = `telemetry-${userId}@test.local`;
  const name = `Telemetry Probe ${workspaceId.slice(0, 8)}`;

  beforeAll(async () => {
    await db.insert(users).values({ id: userId, email, fullName: "Probe Owner", passwordHash: "x" });
    await db.insert(workspaces).values({ id: workspaceId, name, slug: `ws-${workspaceId.slice(0, 8)}` });
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(users).where(eq(users.id, userId));
  });

  // fails_when=the ping grows a field the receiver refuses, or leaks a name
  it("builds what the receiver accepts, and nothing that names anyone", async () => {
    const built = await buildTelemetryPing();
    expect(built).not.toBeNull();
    expect(telemetryPingSchema.safeParse(built).success).toBe(true);
    expect(built!.counts.workspaces).toBeGreaterThanOrEqual(1);
    expect(built!.counts.users).toBeGreaterThanOrEqual(1);
    const wire = JSON.stringify(built);
    for (const secret of [workspaceId, userId, email, name]) expect(wire).not.toContain(secret);
  });

  // fails_when=every install reports one user more than it has
  it("does not count Pace's own system user as a user", async () => {
    await seedPaceSystemUser();
    const people = () => db.$count(users, and(ne(users.id, PACE_SYSTEM_USER_ID), eq(users.kind, "person")));
    // Other suites add and remove users in this database, so only a quiet
    // window gives an exact number. Five tries to find one.
    let exact = false;
    for (let attempt = 0; attempt < 5 && !exact; attempt++) {
      const before = await people();
      const built = await buildTelemetryPing();
      exact = before === (await people()) && built!.counts.users === before;
    }
    expect(exact).toBe(true);
  });
});
