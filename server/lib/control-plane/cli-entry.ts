#!/usr/bin/env node

import {
  cmdConfigure,
  cmdPriorities,
  cmdAlignment,
  cmdCapacity,
  cmdReportProgress,
  cmdContext,
} from "./cli.js";
import { BRAND } from "@shared/brand";

const args = process.argv.slice(2);
const command = args[0];

function getFlag(name: string): string | undefined {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1) return undefined;
  const value = args[idx + 1];
  // Guard against consuming another flag as the value
  if (value === undefined || value.startsWith("--")) return undefined;
  return value;
}

function hasFlag(name: string): boolean {
  return args.includes(`--${name}`);
}

async function main() {
  const json = hasFlag("json");

  switch (command) {
    case "configure": {
      await cmdConfigure({
        apiKey: getFlag("api-key"),
        url: getFlag("url"),
      });
      break;
    }

    case "priorities": {
      await cmdPriorities({ team: getFlag("team"), json });
      break;
    }

    case "alignment": {
      const description = args[1];
      if (!description || description.startsWith("--")) {
        console.error('Usage: pace-cli alignment "<description>" [--team <id>] [--json]');
        process.exit(1);
      }
      await cmdAlignment(description, { team: getFlag("team"), json });
      break;
    }

    case "capacity": {
      await cmdCapacity({ team: getFlag("team"), json });
      break;
    }

    case "report-progress": {
      const initiative = getFlag("initiative");
      if (!initiative) {
        console.error("Usage: pace-cli report-progress --initiative <id> [--metrics <kr:value,...>] [--json]");
        process.exit(1);
      }
      await cmdReportProgress({
        initiative,
        metrics: getFlag("metrics"),
        json,
      });
      break;
    }

    case "context": {
      await cmdContext({ query: getFlag("query"), json });
      break;
    }

    case "help":
    case "--help":
    case "-h":
    case undefined: {
      console.log(`
  pace-cli: ${BRAND.name} Strategic Control Plane CLI

  Commands:
    configure             Set API key and server URL
      --api-key <key>     API key (gv_...)
      --url <url>         Server URL (default: http://localhost:3000)

    priorities            Top strategic priorities
      --team <id>         Filter by team
      --json              Output raw JSON

    alignment "<desc>"    Check initiative alignment with strategy
      --team <id>         Scope to team
      --json              Output raw JSON

    capacity              Team capacity and utilization (Cloud paid plans only)
      --team <id>         Filter by team
      --json              Output raw JSON

    report-progress       Report progress on an initiative
      --initiative <id>   Initiative ID (required)
      --metrics <pairs>   KR updates: "kr1:50,kr2:75"
      --json              Output raw JSON

    context               Query strategic context
      --query "<text>"    Natural language query
      --json              Output raw JSON

    help                  Show this help
`);
      break;
    }

    default: {
      console.error(`Unknown command: ${command}. Run 'pace-cli help' for usage.`);
      process.exit(1);
    }
  }
}

main().catch((err) => {
  const message = err.message || String(err);
  const cause = err.cause?.message || err.cause?.code || "";
  console.error(`Error: ${message}${cause ? ` (${cause})` : ""}`);
  process.exit(1);
});
