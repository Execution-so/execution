import linearUrl from "./linear.svg";
import jiraUrl from "./jira.svg";
import slackUrl from "./slack.svg";

import type { ConnectCardIntegrationType } from "@shared/pace-connect-cards";

/**
 * Static asset map for Phase 2A native integrations. ConnectCard's logo
 * precedence is: catalog.logoUrl (Phase 3 Composio) → this map → monogram.
 */
export const INTEGRATION_LOGO_URLS: Record<ConnectCardIntegrationType, string> = {
  linear: linearUrl,
  jira: jiraUrl,
  slack: slackUrl,
};
