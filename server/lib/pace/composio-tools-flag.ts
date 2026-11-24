/** True when the generic Composio tool adapter is enabled for this deploy. Default OFF. */
export function isComposioToolsEnabled(): boolean {
  return process.env.PACE_COMPOSIO_TOOLS_ENABLED === "true";
}
