import fs from "fs";
import path from "path";
import os from "os";
import { BRAND } from "@shared/brand";
// Types only: the CLI never loads the server's code.
import type { PrioritiesResult } from "./priorities";
import type { AlignmentResult } from "./alignment-check";
import type { ProgressReportResult } from "./progress-reporter";
import type { ContextResult } from "./context-query";

// ---------------------------------------------------------------------------
// Config management
// ---------------------------------------------------------------------------

interface CliConfig {
  apiKey: string;
  baseUrl: string;
}

const CONFIG_DIR = path.join(os.homedir(), ".getvelocity");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

function loadConfig(): CliConfig {
  const envKey = process.env.GETVELOCITY_API_KEY;
  const envUrl = process.env.GETVELOCITY_API_URL;

  let fileConfig: Partial<CliConfig> = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      fileConfig = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    }
  } catch {
    // ignore malformed config
  }

  return {
    apiKey: envKey || fileConfig.apiKey || "",
    baseUrl: envUrl || fileConfig.baseUrl || "http://localhost:3000",
  };
}

function saveConfig(config: CliConfig): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

async function callApi(
  config: CliConfig,
  endpoint: string,
  options?: { method?: string; body?: unknown }
): Promise<any> {
  const url = `${config.baseUrl}/api/v1/control-plane${endpoint}`;
  const resp = await fetch(url, {
    method: options?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`API error ${resp.status}: ${text}`);
  }

  return resp.json();
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const COLORS = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  white: "\x1b[37m",
};

function statusColor(status: string): string {
  switch (status) {
    case "behind": return COLORS.red;
    case "at_risk": return COLORS.yellow;
    case "on_track": return COLORS.green;
    case "achieved": return COLORS.cyan;
    default: return COLORS.dim;
  }
}

// The print functions are typed against what the API returns, so a field
// renamed on the server stops compiling here instead of printing nothing.
function printPriorities({ data: p }: { data: PrioritiesResult }): void {
  console.log(
    `\n${COLORS.bold}Strategic Priorities${COLORS.reset}  (${p.totalActiveKRs} active KRs, ${COLORS.yellow}${p.atRiskCount} at risk${COLORS.reset}, ${COLORS.red}${p.behindCount} behind${COLORS.reset})\n`
  );

  if (!p.priorities?.length) {
    console.log("  No active key results found.");
    return;
  }

  for (const item of p.priorities) {
    const sc = statusColor(item.status);
    const progress = Math.round(item.progressPercentage);
    const score = item.priorityScore;
    console.log(
      `  ${sc}●${COLORS.reset} ${COLORS.bold}${item.keyResultTitle}${COLORS.reset}  ${progress}%  [${item.status}]  score:${score}  ${COLORS.dim}(${item.planName})${COLORS.reset}`
    );
  }
  console.log();
}

function printAlignment({ data: a }: { data: AlignmentResult }): void {
  const score = a.alignmentScore ?? 0;
  const color = score >= 70 ? COLORS.green : score >= 40 ? COLORS.yellow : COLORS.red;

  console.log(
    `\n${COLORS.bold}Alignment Check${COLORS.reset}  Score: ${color}${score}/100${COLORS.reset}\n`
  );

  if (a.recommendation) {
    console.log(`  ${COLORS.cyan}Recommendation:${COLORS.reset} ${a.recommendation}\n`);
  }

  if (a.relatedKeyResults?.length) {
    console.log(`  ${COLORS.bold}Related Key Results:${COLORS.reset}`);
    for (const kr of a.relatedKeyResults) {
      console.log(`    • ${kr.keyResultTitle} (${kr.relevanceScore})`);
    }
  }

  if (a.potentialConflicts?.length) {
    console.log(`\n  ${COLORS.red}Potential Conflicts:${COLORS.reset}`);
    for (const c of a.potentialConflicts) {
      console.log(`    ⚠ ${c.initiativeName}: ${c.reason}`);
    }
  }
  console.log();
}

function printCapacity(data: any): void {
  const c = data.data || data;
  console.log(`\n${COLORS.bold}Capacity & Utilization${COLORS.reset}\n`);

  if (c.teams?.length) {
    for (const team of c.teams) {
      console.log(
        `  ${COLORS.cyan}${team.teamName || team.name}${COLORS.reset}  load: ${team.activeInitiatives ?? "?"}  slack: ${team.slackCapacity ?? "?"}`
      );
    }
  } else {
    console.log(`  Active initiatives: ${c.activeInitiatives ?? "?"}`);
    console.log(`  Slack capacity: ${c.slackCapacity ?? "?"}`);
  }

  if (c.predictedSlips?.length) {
    console.log(`\n  ${COLORS.yellow}Predicted slips:${COLORS.reset}`);
    for (const s of c.predictedSlips) {
      console.log(`    • ${s.title || s}`);
    }
  }

  if (c.recommendations?.length) {
    console.log(`\n  ${COLORS.bold}Recommendations:${COLORS.reset}`);
    for (const r of c.recommendations) {
      console.log(`    → ${r}`);
    }
  }
  console.log();
}

function printProgress({ data: r }: { data: ProgressReportResult }): void {
  console.log(`\n${COLORS.bold}Progress Report${COLORS.reset}\n`);
  console.log(`  Initiative: ${r.initiative.title}`);
  // The server's own sentence: it says how many check-ins were recorded, or
  // that none was. This used to print "Success" either way.
  console.log(`  ${r.message}\n`);
}

function printContext({ data: c }: { data: ContextResult }): void {
  console.log(`\n${COLORS.bold}Strategic Context${COLORS.reset}\n`);

  if (c.relevanceSummary) {
    console.log(`  ${c.relevanceSummary}\n`);
  }

  for (const [title, text] of [
    ["Patterns", c.strategyPatterns],
    ["Recent activity", c.recentActivity],
    ["Documents", c.documentInsights],
  ]) {
    console.log(`  ${COLORS.bold}${title}:${COLORS.reset}\n${text.replace(/^/gm, "    ")}\n`);
  }

  if (c.decisions.length) {
    console.log(`  ${COLORS.bold}Recent Decisions:${COLORS.reset}`);
    for (const d of c.decisions.slice(0, 5)) {
      console.log(`    • ${d.title}`);
    }
    console.log();
  }
}

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------

export async function cmdConfigure(opts: {
  apiKey?: string;
  url?: string;
}): Promise<void> {
  const existing = loadConfig();
  const config: CliConfig = {
    apiKey: opts.apiKey || existing.apiKey,
    baseUrl: opts.url || existing.baseUrl,
  };
  saveConfig(config);
  console.log(`${COLORS.green}✓${COLORS.reset} Configuration saved to ${CONFIG_FILE}`);
  console.log(`  API URL: ${config.baseUrl}`);
  console.log(`  API Key: ${config.apiKey ? config.apiKey.slice(0, 8) + "..." : "(not set)"}`);
}

export async function cmdPriorities(opts: {
  team?: string;
  json?: boolean;
}): Promise<void> {
  const config = loadConfig();
  if (!config.apiKey) {
    console.error("No API key configured. Run: pace-cli configure --api-key <key>");
    process.exit(1);
  }

  const params = opts.team ? `?teamId=${encodeURIComponent(opts.team)}` : "";
  const result = await callApi(config, `/priorities${params}`);

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printPriorities(result);
  }
}

export async function cmdAlignment(
  description: string,
  opts: { team?: string; json?: boolean }
): Promise<void> {
  const config = loadConfig();
  if (!config.apiKey) {
    console.error("No API key configured. Run: pace-cli configure --api-key <key>");
    process.exit(1);
  }

  const params = new URLSearchParams({ description });
  if (opts.team) params.set("teamId", opts.team);
  const result = await callApi(config, `/alignment-check?${params.toString()}`);

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printAlignment(result);
  }
}

export async function cmdCapacity(opts: {
  team?: string;
  json?: boolean;
}): Promise<void> {
  const config = loadConfig();
  if (!config.apiKey) {
    console.error("No API key configured. Run: pace-cli configure --api-key <key>");
    process.exit(1);
  }

  const params = opts.team ? `?teamId=${encodeURIComponent(opts.team)}` : "";
  const result = await callApi(config, `/capacity${params}`).catch((err: Error) => {
    // Only Cloud's paid plans have this route: a free plan answers 403 and a
    // self-hosted server 404.
    throw /^API error 40[34]:/.test(err.message)
      ? new Error(`Capacity is part of ${BRAND.name} Cloud's paid plans. This server or plan does not have it.`)
      : err;
  });

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printCapacity(result);
  }
}

export async function cmdReportProgress(opts: {
  initiative: string;
  metrics?: string;
  json?: boolean;
}): Promise<void> {
  const config = loadConfig();
  if (!config.apiKey) {
    console.error("No API key configured. Run: pace-cli configure --api-key <key>");
    process.exit(1);
  }

  const body: Record<string, any> = { initiativeId: opts.initiative };

  // Parse metrics: "kr1:50,kr2:75"
  if (opts.metrics) {
    body.metrics = opts.metrics.split(",").map((pair) => {
      const [keyResultId, value] = pair.split(":");
      return { keyResultId: keyResultId.trim(), currentValue: parseFloat(value) };
    });
  }

  const result = await callApi(config, "/report-progress", {
    method: "POST",
    body,
  });

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printProgress(result);
  }
}

export async function cmdContext(opts: {
  query?: string;
  json?: boolean;
}): Promise<void> {
  const config = loadConfig();
  if (!config.apiKey) {
    console.error("No API key configured. Run: pace-cli configure --api-key <key>");
    process.exit(1);
  }

  const params = opts.query ? `?query=${encodeURIComponent(opts.query)}` : "";
  const result = await callApi(config, `/context${params}`);

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printContext(result);
  }
}
