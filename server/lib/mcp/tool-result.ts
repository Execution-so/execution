import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export const json = (data: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
export const toolError = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });

/**
 * A tool handler that logs an unexpected failure and answers it plainly. Left
 * alone, the SDK hands the thrown message (a database error's SQL included) to
 * the caller and nothing reaches the server log.
 */
export function guarded<A extends unknown[]>(name: string, fn: (...args: A) => Promise<CallToolResult>) {
  return async (...args: A): Promise<CallToolResult> => {
    try {
      return await fn(...args);
    } catch (error) {
      console.error(`[MCP] ${name} failed:`, error);
      return toolError("Something went wrong on the server. Try again later.");
    }
  };
}
