import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "./mcp-server.js";
import { BRAND } from "@shared/brand";

async function main() {
  if (!process.env.GETVELOCITY_API_KEY) {
    console.error("Error: GETVELOCITY_API_KEY environment variable is required");
    process.exit(1);
  }

  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`${BRAND.name} MCP server started (stdio transport)`);
}

main().catch((err) => {
  console.error("MCP server fatal error:", err);
  process.exit(1);
});
