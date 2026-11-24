import type { PaceTool } from "./types";
import {
  resolveCurrentFocus,
  type CurrentFocusInput,
  type CurrentFocusOutput,
} from "../handlers/get-current-focus-handler";

export const getCurrentFocusTool: PaceTool<CurrentFocusInput, CurrentFocusOutput> = {
  name: "get_current_focus",
  description:
    "Resolve the user's current URL to an entity ID. Call this FIRST when the user refers to 'this plan', " +
    "'this KR', 'this initiative', or 'this room'. Returns `{kind, id, name}` for the focused entity; pass " +
    "the `id` into subsequent write tools. Returns `{kind: 'none'}` if the user is on a list page — when " +
    "this happens, ASK the user which entity instead of guessing.",
  parallelSafe: true,
  inputSchema: { type: "object", properties: {} },
  handler: resolveCurrentFocus,
};
