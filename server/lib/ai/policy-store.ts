import { eq } from "drizzle-orm";
import { db } from "../../db";
import { workspaces } from "@shared/schema";
import { encryptCredentials, decryptCredentials } from "../integrations/oauth-helpers";
import { parseStoredModelPolicy, type ModelPolicy } from "./policy";

export interface WorkspaceModelConfig {
  policy: ModelPolicy | null;
  byokProviderKey: string | null; // 4A: holds ANY provider's key, named honestly from birth
}

/** Discrete pooled read (IRON RULE: callers must NOT wrap this in a transaction
 *  that also spans a model call). */
export async function readWorkspaceModelConfig(workspaceId: string): Promise<WorkspaceModelConfig> {
  const [row] = await db
    .select({ modelPolicy: workspaces.modelPolicy, modelApiKeyEncrypted: workspaces.modelApiKeyEncrypted })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!row) return { policy: null, byokProviderKey: null };
  const parsed = parseStoredModelPolicy(row.modelPolicy);
  if (parsed.invalid) {
    // 8A fail-closed: a policy we can't read might be sovereign - guessing "saas"
    // here is how a perimeter leak starts. Loud, attributable, admin-fixable.
    throw new Error(`workspace ${workspaceId} model policy is unreadable - re-save it via PUT /model-policy`);
  }
  let key: string | null = null;
  if (row.modelApiKeyEncrypted) {
    try {
      key = (decryptCredentials(row.modelApiKeyEncrypted) as { apiKey?: string }).apiKey ?? null;
    } catch {
      // Corrupt ciphertext -> null. Deliberately swallowed WITHOUT logging the
      // ciphertext or any part of it. The factory's deploymentMode guard (2A)
      // turns this into a LOUD error for byok/sovereign, platform fallback for saas.
      key = null;
    }
  }
  return { policy: parsed.policy, byokProviderKey: key };
}

export async function writeWorkspaceModelKey(workspaceId: string, apiKey: string | null): Promise<void> {
  await db
    .update(workspaces)
    .set({ modelApiKeyEncrypted: apiKey ? encryptCredentials({ apiKey }) : null })
    .where(eq(workspaces.id, workspaceId));
}
