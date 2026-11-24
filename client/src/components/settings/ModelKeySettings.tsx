import { useState } from "react";
import { KeyRound, Loader2, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest } from "@/lib/queryClient";
import { tokens } from "@/lib/design-tokens";
import { BRAND } from "@shared/brand";
import { BillingSettings } from "@/edition";

/** BYOK panel (Pivot T6). The key is WRITE-ONLY: the server never returns it,
 *  so this panel only ever knows presence + the last 4 characters. Nothing here
 *  persists the typed key beyond the in-flight request. */
interface ModelPolicyResponse {
  /** T6 renders none of the policy; T9 adds the editor that gives it a shape. */
  policy: Record<string, unknown> | null;
  hasByokKey: boolean;
  keyLast4: string | null;
}

export function ModelKeySettings({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const [draftKey, setDraftKey] = useState("");

  const queryKey = ["model-policy", workspaceId];
  const { data } = useQuery<ModelPolicyResponse>({
    queryKey,
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/workspaces/${workspaceId}/model-policy`);
      const json = (await res.json()) as { success?: boolean; data?: ModelPolicyResponse; error?: string };
      if (!json.success || !json.data) {
        throw new Error(json.error || "Failed to load the workspace key status");
      }
      return json.data;
    },
    staleTime: 5 * 60 * 1000, // workspace data convention
  });

  const saveKey = useMutation({
    mutationFn: async (apiKey: string) => {
      await apiRequest("PUT", `/api/workspaces/${workspaceId}/model-key`, { apiKey });
    },
    onSuccess: () => {
      setDraftKey("");
      queryClient.invalidateQueries({ queryKey });
      toast.success("Workspace API key saved");
    },
    onError: (err: Error) => toast.error(err.message || "Failed to save the key"),
  });

  const removeKey = useMutation({
    mutationFn: async () => {
      await apiRequest("DELETE", `/api/workspaces/${workspaceId}/model-key`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      toast.success("Workspace API key removed");
    },
    onError: (err: Error) => toast.error(err.message || "Failed to remove the key"),
  });

  const busy = saveKey.isPending || removeKey.isPending;

  return (
    <div className="space-y-4">
      <p className="text-sm" style={{ color: tokens.fg[4] }}>
        {BillingSettings ? (
          <>
            Run this workspace on your own provider account. When a workspace key is set, every
            AI request uses it and usage is billed to you, not to your {BRAND.name} plan.
          </>
        ) : (
          // An edition with no plans runs on the server's own key already.
          <>
            Give this workspace its own Anthropic API key. When one is set, every AI request
            in this workspace uses it instead of the key in the server&apos;s .env file. For
            another provider, set the AI_* lines in that file.
          </>
        )}
      </p>

      {data?.hasByokKey && (
        <div
          className="flex items-center justify-between gap-4 rounded-xl px-4 py-3"
          style={{ background: tokens.bg.subtle, border: `1px solid ${tokens.border.default}` }}
        >
          <div className="flex items-center gap-2 text-sm" style={{ color: tokens.fg[2] }}>
            <KeyRound size={14} />
            <span>
              Workspace API key in use (&bull;&bull;&bull;&bull;{data.keyLast4}) - AI usage
              is billed to your provider account.
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="gap-2 shrink-0 hover:bg-muted"
            style={{ borderColor: tokens.border.default, color: tokens.fg[3] }}
            disabled={busy}
            onClick={() => removeKey.mutate()}
          >
            {removeKey.isPending ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            Remove key
          </Button>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="workspace-model-key" style={{ color: tokens.fg[3] }}>
          {data?.hasByokKey ? "Replace key" : "Workspace API key"}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="workspace-model-key"
            type="password"
            autoComplete="off"
            placeholder="Paste your provider API key"
            value={draftKey}
            onChange={(e) => setDraftKey(e.target.value)}
            disabled={busy}
            style={{
              background: tokens.bg.subtle,
              borderColor: tokens.border.default,
              color: tokens.fg[1],
            }}
          />
          <Button
            className="shrink-0 bg-primary hover:bg-primary/90"
            style={{ color: tokens.bg.canvas }}
            disabled={!draftKey.trim() || busy}
            onClick={() => saveKey.mutate(draftKey.trim())}
          >
            {saveKey.isPending ? <Loader2 size={14} className="animate-spin mr-2" /> : null}
            Save key
          </Button>
        </div>
        <p className="text-xs" style={{ color: tokens.fg[4] }}>
          The key is encrypted at rest and never shown again after saving. We validate it with
          the provider before storing it.
        </p>
      </div>
    </div>
  );
}
