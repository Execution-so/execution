import { useState } from "react";
import { KeyRound, Plus, Copy, Check, Loader2, Trash2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  useApiKeys,
  useCreateApiKey,
  useRevokeApiKey,
  type CreateApiKeyResult,
} from "@/hooks/use-api-keys";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { PaceSays } from "@/components/pace/PaceSays";
import { SkeletonTableRow } from "@/components/ui/skeleton-screens";
import { settingsCopy } from "@/lib/copy/settings";
import { useAuth } from "@/context/AuthContext";

export function ApiKeysSettings({ workspaceId: _workspaceId }: { workspaceId: string }) {
  const density = useDensity();
  // /capacity is a paid route: without forecasts it answers 403 (Cloud Free)
  // or 404 (a self-hosted server), so it is not listed there.
  const hasCapacity = useAuth().currentWorkspace?.features?.predictiveIntelligence !== false;
  const { data: keys, isLoading } = useApiKeys();
  const createMutation = useCreateApiKey();
  const revokeMutation = useRevokeApiKey();

  const [createOpen, setCreateOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState<CreateApiKeyResult | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCreate = async () => {
    if (!newKeyName.trim()) return;
    try {
      const result = await createMutation.mutateAsync({ name: newKeyName.trim() });
      setCreatedKey(result);
      setNewKeyName("");
      toast.success("API key created");
    } catch (err: any) {
      toast.error(err.message || "Failed to create API key");
    }
  };

  const handleCopy = async () => {
    if (!createdKey) return;
    await navigator.clipboard.writeText(createdKey.rawKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRevoke = async (keyId: string) => {
    try {
      await revokeMutation.mutateAsync(keyId);
      toast.success("API key revoked");
    } catch (err: any) {
      toast.error(err.message || "Failed to revoke API key");
    }
  };

  const handleCloseCreateDialog = () => {
    setCreateOpen(false);
    setCreatedKey(null);
    setNewKeyName("");
    setCopied(false);
  };

  const activeKeys = keys?.filter((k) => !k.revokedAt) ?? [];
  const revokedKeys = keys?.filter((k) => k.revokedAt) ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2
            className="text-lg font-semibold flex items-center gap-2"
            style={{ color: tokens.fg[1] }}
          >
            <KeyRound size={20} />
            API Keys
          </h2>
          <p className="text-sm mt-1" style={{ color: tokens.fg[4] }}>
            {settingsCopy.cards.apiKeys.subtitle}
          </p>
        </div>
        <Dialog
          open={createOpen}
          onOpenChange={(open) => {
            if (!open) handleCloseCreateDialog();
            else setCreateOpen(true);
          }}
        >
          <DialogTrigger asChild>
            <Button size="sm" className="gap-1.5">
              <Plus size={14} />
              Generate API Key
            </Button>
          </DialogTrigger>
          <DialogContent
            style={{
              background: tokens.bg.surface,
              borderColor: tokens.border.default,
            }}
          >
            {!createdKey ? (
              <>
                <DialogHeader>
                  <DialogTitle style={{ color: tokens.fg[1] }}>
                    Generate API Key
                  </DialogTitle>
                  <DialogDescription>
                    Create a new API key for the Control Plane API. The key will only be shown once.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2">
                  <div>
                    <Label htmlFor="key-name" style={{ color: tokens.fg[3] }}>
                      Key Name
                    </Label>
                    <Input
                      id="key-name"
                      placeholder="e.g., CI/CD Pipeline, Claude Code"
                      value={newKeyName}
                      onChange={(e) => setNewKeyName(e.target.value)}
                      className="mt-1.5"
                      style={{
                        background: tokens.bg.subtle,
                        borderColor: tokens.border.default,
                        color: tokens.fg[1],
                      }}
                      onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={handleCloseCreateDialog}>
                    Cancel
                  </Button>
                  <Button
                    onClick={handleCreate}
                    disabled={!newKeyName.trim() || createMutation.isPending}
                  >
                    {createMutation.isPending && (
                      <Loader2 size={14} className="animate-spin mr-1.5" />
                    )}
                    Generate
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <>
                <DialogHeader>
                  <DialogTitle style={{ color: tokens.fg[1] }}>
                    API Key Created
                  </DialogTitle>
                  <DialogDescription>
                    Copy your API key now. This key will only be shown once and cannot be retrieved later.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2">
                  <div
                    className="flex items-center gap-2 p-3 rounded-lg"
                    style={{
                      background: tokens.bg.subtle,
                      border: `1px solid ${tokens.border.default}`,
                    }}
                  >
                    <code className="text-sm text-(--steady) flex-1 break-all font-mono">
                      {createdKey.rawKey}
                    </code>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={handleCopy}
                      className="shrink-0"
                      aria-label={copied ? "Copied to clipboard" : "Copy API key to clipboard"}
                    >
                      {copied ? (
                        <Check size={14} className="text-(--steady)" />
                      ) : (
                        <Copy size={14} />
                      )}
                    </Button>
                  </div>
                  <div className="flex items-start gap-2 p-2.5 rounded-md bg-(--caution-tint) border border-(--caution-rule)">
                    <AlertTriangle size={14} className="text-(--caution) mt-0.5 shrink-0" />
                    <span className="text-xs text-(--caution)">
                      Store this key securely. It will not be displayed again.
                    </span>
                  </div>
                </div>
                <DialogFooter>
                  <Button onClick={handleCloseCreateDialog}>Done</Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>

      {/* Pace nudge - surfaces the reveal-once contract before any Create */}
      <PaceSays>{settingsCopy.cards.apiKeys.paceSays}</PaceSays>

      {/* Loading state - skeleton table rows mirror the active-keys layout */}
      {isLoading && (
        <div
          className="rounded-lg overflow-hidden"
          style={{ border: `1px solid ${tokens.border.default}` }}
        >
          <SkeletonTableRow columns={6} className="px-4" />
          <SkeletonTableRow columns={6} className="px-4" />
          <SkeletonTableRow columns={6} className="px-4" />
        </div>
      )}

      {/* Active keys table */}
      {!isLoading && activeKeys.length > 0 && (
        <div
          className="rounded-lg overflow-hidden"
          style={{ border: `1px solid ${tokens.border.default}` }}
        >
          <table className="w-full text-sm">
            <thead>
              <tr
                style={{
                  background: tokens.bg.subtle,
                  borderBottom: `1px solid ${tokens.border.default}`,
                }}
              >
                <th
                  className="text-left px-4 py-2.5 font-medium"
                  style={{ color: tokens.fg[4] }}
                >
                  Name
                </th>
                <th
                  className="text-left px-4 py-2.5 font-medium"
                  style={{ color: tokens.fg[4] }}
                >
                  Key
                </th>
                <th
                  className="text-left px-4 py-2.5 font-medium"
                  style={{ color: tokens.fg[4] }}
                >
                  Created
                </th>
                <th
                  className="text-left px-4 py-2.5 font-medium"
                  style={{ color: tokens.fg[4] }}
                >
                  Last Used
                </th>
                <th
                  className="text-left px-4 py-2.5 font-medium"
                  style={{ color: tokens.fg[4] }}
                >
                  Expires
                </th>
                <th
                  className="text-right px-4 py-2.5 font-medium"
                  style={{ color: tokens.fg[4] }}
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {activeKeys.map((key) => (
                <tr
                  key={key.id}
                  className="hover:bg-muted transition-colors"
                  style={{
                    borderBottom: `1px solid ${tokens.border.default}`,
                  }}
                >
                  <td
                    className="px-4 font-medium"
                    style={{
                      paddingTop: density.rowPadY,
                      paddingBottom: density.rowPadY,
                      color: tokens.fg[1],
                    }}
                  >
                    {key.name}
                  </td>
                  <td
                    className="px-4"
                    style={{
                      paddingTop: density.rowPadY,
                      paddingBottom: density.rowPadY,
                    }}
                  >
                    <code
                      className="text-xs px-1.5 py-0.5 rounded font-mono"
                      style={{
                        color: tokens.fg[4],
                        background: tokens.bg.subtle,
                      }}
                    >
                      {key.keyPrefix}
                    </code>
                  </td>
                  <td
                    className="px-4"
                    style={{
                      paddingTop: density.rowPadY,
                      paddingBottom: density.rowPadY,
                      color: tokens.fg[4],
                    }}
                  >
                    {formatDistanceToNow(new Date(key.createdAt), { addSuffix: true })}
                  </td>
                  <td
                    className="px-4"
                    style={{
                      paddingTop: density.rowPadY,
                      paddingBottom: density.rowPadY,
                      color: tokens.fg[4],
                    }}
                  >
                    {key.lastUsedAt
                      ? formatDistanceToNow(new Date(key.lastUsedAt), { addSuffix: true })
                      : "Never"}
                  </td>
                  <td
                    className="px-4"
                    style={{
                      paddingTop: density.rowPadY,
                      paddingBottom: density.rowPadY,
                      color: tokens.fg[4],
                    }}
                  >
                    {key.expiresAt
                      ? formatDistanceToNow(new Date(key.expiresAt), { addSuffix: true })
                      : "Never"}
                  </td>
                  <td
                    className="px-4 text-right"
                    style={{
                      paddingTop: density.rowPadY,
                      paddingBottom: density.rowPadY,
                    }}
                  >
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-(--drift) hover:text-(--drift) hover:bg-(--drift-tint)"
                          aria-label={`Revoke ${key.name}`}
                        >
                          <Trash2 size={14} className="mr-1" />
                          Revoke
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent
                        style={{
                          background: tokens.bg.surface,
                          borderColor: tokens.border.default,
                        }}
                      >
                        <AlertDialogHeader>
                          <AlertDialogTitle style={{ color: tokens.fg[1] }}>
                            Revoke API Key
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            Are you sure you want to revoke &quot;{key.name}&quot;? Any integrations using this key will immediately lose access.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => handleRevoke(key.id)}
                            className="bg-(--drift) hover:opacity-90"
                          >
                            Revoke
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && activeKeys.length === 0 && (
        <div
          className="flex flex-col items-center justify-center py-12 rounded-lg"
          style={{ border: `1px dashed ${tokens.border.default}` }}
        >
          <KeyRound size={32} className="mb-3" style={{ color: tokens.fg[4] }} />
          <p className="text-sm" style={{ color: tokens.fg[3] }}>
            No API keys yet
          </p>
          <p className="text-xs mt-1" style={{ color: tokens.fg[4] }}>
            Generate an API key to start using the Control Plane API.
          </p>
        </div>
      )}

      {/* Revoked keys */}
      {revokedKeys.length > 0 && (
        <div>
          <h3 className="text-sm font-medium mb-2" style={{ color: tokens.fg[4] }}>
            Revoked Keys
          </h3>
          <div
            className="rounded-lg overflow-hidden opacity-60"
            style={{ border: `1px solid ${tokens.border.default}` }}
          >
            <table className="w-full text-sm">
              <tbody>
                {revokedKeys.map((key) => (
                  <tr
                    key={key.id}
                    style={{
                      borderBottom: `1px solid ${tokens.border.default}`,
                    }}
                  >
                    <td
                      className="px-4 py-2.5"
                      style={{ color: tokens.fg[4] }}
                    >
                      {key.name}
                    </td>
                    <td className="px-4 py-2.5">
                      <code
                        className="text-xs font-mono"
                        style={{ color: tokens.fg[4] }}
                      >
                        {key.keyPrefix}
                      </code>
                    </td>
                    <td className="px-4 py-2.5" style={{ color: tokens.fg[4] }}>
                      Revoked {key.revokedAt && formatDistanceToNow(new Date(key.revokedAt), { addSuffix: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Usage guide */}
      <div
        className="p-4 rounded-lg"
        style={{
          background: tokens.bg.subtle,
          border: `1px solid ${tokens.border.default}`,
        }}
      >
        <h3 className="text-sm font-medium mb-2" style={{ color: tokens.fg[1] }}>
          Quick Start
        </h3>
        <code
          className="block text-xs p-3 rounded font-mono whitespace-pre"
          style={{
            color: tokens.fg[3],
            background: tokens.bg.surface,
          }}
        >
{`curl -H "Authorization: Bearer YOUR_API_KEY" \\
  ${typeof window !== "undefined" ? window.location.origin : ""}/api/v1/control-plane/priorities`}
        </code>
        <p className="text-xs mt-2" style={{ color: tokens.fg[4] }}>
          Available endpoints: /priorities, /alignment-check, {hasCapacity ? "/capacity, " : ""}/report-progress, /context
        </p>
      </div>
    </div>
  );
}
