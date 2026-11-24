/**
 * Registering this server's GitHub App from inside the product. Self-hosted
 * only: Cloud has one app, set in its environment.
 *
 * It is GitHub's manifest flow. The server hands GitHub a description of the
 * app (the manifest), the admin confirms it on GitHub, and GitHub hands back a
 * one-time code that buys the app's credentials, once. They are kept in the
 * data volume beside the server's generated secrets and read into the
 * environment, which is where client.ts looks for them.
 */
import crypto from "crypto";
import fs from "fs";
import net from "net";
import path from "path";
import { asc } from "drizzle-orm";
import { workspaces } from "@shared/schema";
import { BRAND } from "@shared/brand";
import { db } from "../../../db";
import { isSelfHosted } from "../../billing/tier-config";

/** What client.ts needs. A value set in the environment wins over a stored one. */
const KEYS = [
  "GITHUB_APP_ID",
  "GITHUB_APP_SLUG",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_WEBHOOK_SECRET",
] as const;
export type GithubAppCredentials = Record<(typeof KEYS)[number], string>;

const dataDir = () => process.env.DATA_DIR || "/data";
const credentialsFile = () => path.join(dataDir(), "github-app.json");

/** The address people open this server at. GitHub sends the browser back to it. */
export const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");

/**
 * Boot: reads a registered app into the environment. Key by key, a value the
 * admin set in the environment stays. Returns whether a stored app was found.
 */
export function loadStoredGithubApp(): boolean {
  if (!isSelfHosted()) return false;
  let stored: Partial<GithubAppCredentials>;
  try {
    stored = JSON.parse(fs.readFileSync(credentialsFile(), "utf8"));
  } catch (err) {
    // No file is the usual case: no app was registered from here. Anything
    // else is worth a line, or the server says "no GitHub App" beside one.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`[github-app] could not read ${credentialsFile()}:`, (err as Error).message);
    }
    return false;
  }
  for (const key of KEYS) {
    const value = stored?.[key];
    if (!process.env[key] && typeof value === "string" && value) process.env[key] = value;
  }
  return true;
}

/** Keeps the credentials for the next start, and puts them to work in this one. */
export function storeGithubApp(app: GithubAppCredentials): void {
  const file = credentialsFile();
  // Written whole, then moved into place: a crash cannot leave half a key.
  const partial = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(partial, JSON.stringify(app), { mode: 0o600 });
  fs.renameSync(partial, file);
  for (const key of KEYS) process.env[key] = app[key];
}

/**
 * Whether this server can take a GitHub App from the manifest flow at all:
 * self-hosted, with no part of an app in its environment (an admin who wrote
 * some of the four lines by hand finishes them by hand), and with somewhere to
 * keep the credentials. Checked before the admin is sent to GitHub, so an app
 * is never created whose key the server then cannot keep.
 */
export function canRegisterGithubApp(): boolean {
  if (!isSelfHosted() || KEYS.some((key) => !!process.env[key])) return false;
  try {
    fs.accessSync(dataDir(), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The workspace that owns the install: the first one made. With open sign up
 * a later workspace belongs to whoever signed up, and they do not get to
 * choose the app every workspace on the server installs.
 */
export async function isInstallWorkspace(workspaceId: string): Promise<boolean> {
  const [first] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .orderBy(asc(workspaces.createdAt), asc(workspaces.id))
    .limit(1);
  return first?.id === workspaceId;
}

// Addresses GitHub cannot call. It refuses a webhook URL on one of these.
const unreachable = new net.BlockList();
unreachable.addSubnet("127.0.0.0", 8);
unreachable.addSubnet("10.0.0.0", 8);
unreachable.addSubnet("172.16.0.0", 12);
unreachable.addSubnet("192.168.0.0", 16);
unreachable.addSubnet("169.254.0.0", 16);
unreachable.addSubnet("100.64.0.0", 10);
unreachable.addAddress("0.0.0.0");
unreachable.addAddress("::", "ipv6");
unreachable.addAddress("::1", "ipv6");
unreachable.addSubnet("fc00::", 7, "ipv6");
unreachable.addSubnet("fe80::", 10, "ipv6");

/** Whether GitHub can deliver webhooks to this address. Unsure means no. */
export function isReachableFromGithub(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  const family = net.isIP(host);
  if (family) return !unreachable.check(host, family === 6 ? "ipv6" : "ipv4");
  // A bare machine name, or a name only this network resolves.
  if (!host.includes(".")) return false;
  return !/\.(localhost|local|internal|lan|home|test|example|invalid)$/.test(host);
}

/**
 * GitHub App names are unique across GitHub and at most 34 characters. The
 * workspace name tells the admin which app this is, the tag keeps two installs
 * apart. GitHub shows the name before it creates the app, and it can be edited
 * there.
 */
function appName(workspaceName: string): string {
  const tag = crypto.randomBytes(2).toString("hex");
  const room = 34 - BRAND.name.length - tag.length - 2;
  const team = workspaceName
    .replace(/['’]/g, "")
    .replace(/[^A-Za-z0-9 .-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, room)
    .trim();
  return [BRAND.name, team, tag].filter(Boolean).join(" ");
}

/**
 * The app the connectors guide describes, as GitHub's manifest: read-only on
 * the same four permissions, installable only by the account that makes it.
 * Where GitHub cannot reach this server the webhook and its events are left
 * out, as GitHub refuses a webhook it cannot deliver to. The pull request list
 * needs neither.
 */
export function buildGithubAppManifest(workspaceName: string) {
  const base = appUrl();
  return {
    name: appName(workspaceName),
    url: base,
    redirect_url: `${base}/api/integrations/github/manifest/callback`,
    setup_url: `${base}/api/integrations/github/callback`,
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
    ...(isReachableFromGithub(base)
      ? {
          hook_attributes: { url: `${base}/api/integrations/github/webhook`, active: true },
          default_events: ["push", "pull_request", "deployment_status", "release"],
        }
      : {}),
  };
}

/** Where the browser posts the manifest: the admin's own account, or an organization. */
export function manifestFormAction(state: string, organization?: string): string {
  const owner = organization ? `organizations/${encodeURIComponent(organization)}/` : "";
  return `https://github.com/${owner}settings/apps/new?state=${encodeURIComponent(state)}`;
}

/**
 * Trades the one-time code GitHub sent back for the app's credentials. The
 * code is good for an hour and for one use, and the call needs no token.
 */
export async function convertManifestCode(code: string): Promise<GithubAppCredentials> {
  const res = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: "POST",
    headers: { accept: "application/vnd.github+json", "user-agent": `${BRAND.name} self-hosted` },
  });
  if (res.status !== 201) throw new Error(`GitHub answered ${res.status} to the manifest code`);
  const app = (await res.json()) as { id?: number; slug?: string; pem?: string; webhook_secret?: string | null };
  if (!app?.id || !app.slug || !app.pem) throw new Error("GitHub's answer has no app id, slug or private key");
  return {
    GITHUB_APP_ID: String(app.id),
    GITHUB_APP_SLUG: app.slug,
    GITHUB_APP_PRIVATE_KEY: app.pem,
    // GitHub makes a secret only when the manifest named a webhook. Without
    // one the server makes its own, so the app counts as set up and a webhook
    // added on GitHub later has a secret to be given.
    GITHUB_APP_WEBHOOK_SECRET: app.webhook_secret || crypto.randomBytes(32).toString("hex"),
  };
}
