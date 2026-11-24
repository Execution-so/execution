/**
 * Registering the server's GitHub App from inside the product (self-hosted).
 * Pure checks: a temp directory stands in for the data volume, fetch is
 * stubbed, and the one database read is a stub.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { BRAND } from "@shared/brand";

const workspacesTable = vi.hoisted(() => ({ first: [] as { id: string }[], orderBy: [] as unknown[] }));
vi.mock("../../../db", () => ({
  db: {
    select: () => ({
      from: () => ({
        orderBy: (...by: unknown[]) => {
          workspacesTable.orderBy = by;
          return { limit: async () => workspacesTable.first };
        },
      }),
    }),
  },
}));

import {
  appUrl,
  buildGithubAppManifest,
  canRegisterGithubApp,
  convertManifestCode,
  isInstallWorkspace,
  isReachableFromGithub,
  loadStoredGithubApp,
  manifestFormAction,
  storeGithubApp,
} from "./app-registration";

const KEYS = ["GITHUB_APP_ID", "GITHUB_APP_SLUG", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_WEBHOOK_SECRET"] as const;
const APP = {
  GITHUB_APP_ID: "123456",
  GITHUB_APP_SLUG: "execution-so-acme-1a2b",
  // A stand-in with the shape of a key: several lines and a base64 tail.
  GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nabc+/def==\n-----END RSA PRIVATE KEY-----\n",
  GITHUB_APP_WEBHOOK_SECRET: "hook-secret",
};

let dataDir: string;
const file = () => path.join(dataDir, "github-app.json");

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "github-app-"));
  vi.stubEnv("SELF_HOSTED", "true");
  vi.stubEnv("DATA_DIR", dataDir);
  vi.stubEnv("APP_URL", "https://okrs.example.com");
  // Whatever the machine's own .env holds is out of the picture, and what the
  // code under test writes into the environment is undone afterwards.
  for (const key of KEYS) vi.stubEnv(key, "");
  workspacesTable.first = [{ id: "ws-1" }];
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("the manifest", () => {
  it("describes the app the connectors guide describes: read only, private, with the webhook", () => {
    const manifest = buildGithubAppManifest("Acme Rockets");
    expect(manifest).toMatchObject({
      url: "https://okrs.example.com",
      redirect_url: "https://okrs.example.com/api/integrations/github/manifest/callback",
      setup_url: "https://okrs.example.com/api/integrations/github/callback",
      setup_on_update: true,
      public: false,
      request_oauth_on_install: false,
      default_permissions: {
        contents: "read",
        pull_requests: "read",
        deployments: "read",
        issues: "read",
        metadata: "read",
      },
      hook_attributes: { url: "https://okrs.example.com/api/integrations/github/webhook", active: true },
      default_events: ["push", "pull_request", "deployment_status", "release"],
    });
    // Nothing the app can write with.
    expect(Object.values(manifest.default_permissions).every((level) => level === "read")).toBe(true);
  });

  it.each(["http://localhost:3000", "http://192.168.1.20:3000", "http://okrs.local", "http://buildbox:3000"])(
    "leaves the webhook and its events out where GitHub cannot reach the server (%s)",
    (url) => {
      vi.stubEnv("APP_URL", url);
      const manifest = buildGithubAppManifest("Acme");
      expect(manifest).not.toHaveProperty("hook_attributes");
      expect(manifest).not.toHaveProperty("default_events");
      // The browser still comes back to this server.
      expect(manifest.redirect_url).toBe(`${url}/api/integrations/github/manifest/callback`);
    },
  );

  it("names the app after the workspace, with a tag that keeps two installs apart", () => {
    const tagged = new RegExp(`^${BRAND.name.replace(".", "\\.")} Acme Rockets [0-9a-f]{4}$`);
    expect(buildGithubAppManifest("Acme Rockets").name).toMatch(tagged);
  });

  it.each([
    ["The International Federation of Long Workspace Names", /^\S+ The Internationa [0-9a-f]{4}$/],
    ["Acme Rocketship X Y", /^\S+ Acme Rocketship [0-9a-f]{4}$/],
    ["O'Neil & Sons (EU)", /^\S+ ONeil Sons EU [0-9a-f]{4}$/],
    ["", /^\S+ [0-9a-f]{4}$/],
    ["🚀🚀", /^\S+ [0-9a-f]{4}$/],
  ])("keeps the name inside GitHub's 34 characters and its plain alphabet (%j)", (workspace, shape) => {
    const { name } = buildGithubAppManifest(workspace);
    expect(name).toMatch(shape);
    expect(name.length).toBeLessThanOrEqual(34);
    expect(name).not.toMatch(/\s\s/);
  });

  it("takes the server's address without a trailing slash, and localhost when none is set", () => {
    vi.stubEnv("APP_URL", "https://okrs.example.com//");
    expect(appUrl()).toBe("https://okrs.example.com");
    vi.stubEnv("APP_URL", "");
    expect(appUrl()).toBe("http://localhost:3000");
  });
});

describe("isReachableFromGithub", () => {
  it.each([
    "https://okrs.example.com",
    "http://okrs.example.com:8080/",
    "https://8.8.8.8",
    "https://[2606:4700:4700::1111]",
  ])("yes for a public address (%s)", (url) => {
    expect(isReachableFromGithub(url)).toBe(true);
  });

  it.each([
    "http://localhost:3000",
    "http://app.localhost",
    "http://127.0.0.1:3000",
    "http://10.1.2.3",
    "http://172.16.0.9",
    "http://172.31.255.255",
    "http://192.168.0.5",
    "http://169.254.10.10",
    "http://100.64.0.1",
    "http://0.0.0.0:3000",
    "http://[::1]:3000",
    "http://[fd12:3456::1]",
    "http://[fe80::1]",
    "http://buildbox",
    "http://okrs.local",
    "http://okrs.internal",
    "http://okrs.lan",
    "http://okrs.test",
    "not an address",
    "",
  ])("no for an address only this network knows (%j)", (url) => {
    expect(isReachableFromGithub(url)).toBe(false);
  });

  it("does not mistake a public range for the private one beside it", () => {
    expect(isReachableFromGithub("http://172.32.0.1")).toBe(true);
    expect(isReachableFromGithub("http://11.0.0.1")).toBe(true);
    expect(isReachableFromGithub("http://192.169.0.1")).toBe(true);
  });
});

describe("manifestFormAction", () => {
  it("posts to the admin's own account, or to an organization, with the state in the address", () => {
    expect(manifestFormAction("a.b")).toBe("https://github.com/settings/apps/new?state=a.b");
    expect(manifestFormAction("a+b/c=", "my-org")).toBe(
      "https://github.com/organizations/my-org/settings/apps/new?state=a%2Bb%2Fc%3D",
    );
  });

  it("cannot be steered off its path by the organization's name", () => {
    expect(manifestFormAction("s", "../../evil?x=")).toBe(
      "https://github.com/organizations/..%2F..%2Fevil%3Fx%3D/settings/apps/new?state=s",
    );
  });
});

describe("the stored credentials", () => {
  it("are kept in the data directory, readable by the server alone, and put to work at once", () => {
    storeGithubApp(APP);
    expect(JSON.parse(fs.readFileSync(file(), "utf8"))).toEqual(APP);
    expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
    // No half-written file is left beside it.
    expect(fs.readdirSync(dataDir)).toEqual(["github-app.json"]);
    for (const key of KEYS) expect(process.env[key]).toBe(APP[key]);
  });

  it("come back on the next start, the key intact", () => {
    storeGithubApp(APP);
    for (const key of KEYS) vi.stubEnv(key, "");
    expect(loadStoredGithubApp()).toBe(true);
    for (const key of KEYS) expect(process.env[key]).toBe(APP[key]);
  });

  it("give way, key by key, to a value the admin set in the environment", () => {
    storeGithubApp(APP);
    for (const key of KEYS) vi.stubEnv(key, "");
    vi.stubEnv("GITHUB_APP_SLUG", "set-by-hand");
    expect(loadStoredGithubApp()).toBe(true);
    expect(process.env.GITHUB_APP_SLUG).toBe("set-by-hand");
    expect(process.env.GITHUB_APP_ID).toBe(APP.GITHUB_APP_ID);
  });

  it("are not read on Cloud, whatever sits in the directory", () => {
    storeGithubApp(APP);
    for (const key of KEYS) vi.stubEnv(key, "");
    vi.stubEnv("SELF_HOSTED", "");
    expect(loadStoredGithubApp()).toBe(false);
    for (const key of KEYS) expect(process.env[key]).toBe("");
  });

  it("with no file, there is nothing to load and nothing to say", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(loadStoredGithubApp()).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("with a file that cannot be read, says so and carries on without an app", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.writeFileSync(file(), "{ not json");
    expect(loadStoredGithubApp()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    for (const key of KEYS) expect(process.env[key]).toBe("");
  });

  it("ignores what is not a string in the file", () => {
    fs.writeFileSync(file(), JSON.stringify({ GITHUB_APP_ID: 42, GITHUB_APP_SLUG: "kept" }));
    expect(loadStoredGithubApp()).toBe(true);
    expect(process.env.GITHUB_APP_ID).toBe("");
    expect(process.env.GITHUB_APP_SLUG).toBe("kept");
  });
});

describe("canRegisterGithubApp", () => {
  it("yes on a self-hosted server with no app and somewhere to keep one", () => {
    expect(canRegisterGithubApp()).toBe(true);
  });

  it("no on Cloud", () => {
    vi.stubEnv("SELF_HOSTED", "");
    expect(canRegisterGithubApp()).toBe(false);
  });

  it.each(KEYS)("no once any part of an app is in the environment (%s)", (key) => {
    vi.stubEnv(key, "something");
    expect(canRegisterGithubApp()).toBe(false);
  });

  it("no where the credentials could not be kept", () => {
    vi.stubEnv("DATA_DIR", path.join(dataDir, "missing"));
    expect(canRegisterGithubApp()).toBe(false);
  });

  it("no once an app has been registered from here", () => {
    storeGithubApp(APP);
    expect(canRegisterGithubApp()).toBe(false);
  });
});

describe("isInstallWorkspace", () => {
  it("is the first workspace made, and no other", async () => {
    expect(await isInstallWorkspace("ws-1")).toBe(true);
    expect(await isInstallWorkspace("ws-2")).toBe(false);
  });

  it("is nobody's on a server with no workspace", async () => {
    workspacesTable.first = [];
    expect(await isInstallWorkspace("ws-1")).toBe(false);
  });

  // The stub above answers whatever it is asked, so the question is pinned here.
  it("asks for the oldest workspace, with the id to settle a tie", async () => {
    await isInstallWorkspace("ws-1");
    const dialect = new PgDialect();
    expect(workspacesTable.orderBy.map((by) => dialect.sqlToQuery(by as SQL).sql)).toEqual([
      '"workspaces"."created_at" asc',
      '"workspaces"."id" asc',
    ]);
  });
});

describe("convertManifestCode", () => {
  const github = (status: number, body: unknown) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("trades the code for the app's credentials, once, with no token", async () => {
    const fetchMock = github(201, {
      id: 123456,
      slug: "execution-so-acme-1a2b",
      pem: APP.GITHUB_APP_PRIVATE_KEY,
      webhook_secret: "hook-secret",
      client_id: "Iv1.abc",
      client_secret: "not kept",
    });
    expect(await convertManifestCode("abc/123")).toEqual(APP);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/app-manifests/abc%2F123/conversions");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ accept: "application/vnd.github+json" });
    expect(init.headers).not.toHaveProperty("authorization");
  });

  it("makes its own webhook secret where the manifest named no webhook", async () => {
    github(201, { id: 1, slug: "s", pem: "key", webhook_secret: null });
    const first = await convertManifestCode("code");
    expect(first.GITHUB_APP_WEBHOOK_SECRET).toMatch(/^[0-9a-f]{64}$/);
    const second = await convertManifestCode("code");
    expect(second.GITHUB_APP_WEBHOOK_SECRET).not.toBe(first.GITHUB_APP_WEBHOOK_SECRET);
  });

  it.each([404, 422, 500, 200])("refuses an answer of %i", async (status) => {
    github(status, { id: 1, slug: "s", pem: "key" });
    await expect(convertManifestCode("code")).rejects.toThrow(String(status));
  });

  it.each([
    { slug: "s", pem: "key" },
    { id: 1, pem: "key" },
    { id: 1, slug: "s" },
  ])("refuses an answer with a part of the app missing (%j)", async (body) => {
    github(201, body);
    await expect(convertManifestCode("code")).rejects.toThrow(/no app id, slug or private key/);
  });
});
