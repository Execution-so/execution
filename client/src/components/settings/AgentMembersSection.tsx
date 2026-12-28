import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Bot } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { AGENT_NAME_MAX, type AgentMemberDto, type AgentMemberKey } from "@shared/agent-members";
import { Field } from "@/components/tasks/Field";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { useTeams } from "@/hooks/use-api";
import {
  isAgentLimitError,
  isNameTakenError,
  isNotFoundError,
  useAddAgent,
  useAgentMembers,
  useRegenerateAgentKey,
  useRemoveAgent,
} from "@/hooks/use-agent-members";
import { settingsCopy } from "@/lib/copy/settings";
import { BillingSettings } from "@/edition";

const c = settingsCopy.cards.agents;

/** Settings, Members: agent members for owners and admins (decision 0015, plan PR 3). */
export function AgentMembersSection({ workspaceId }: { workspaceId: string }) {
  const list = useAgentMembers(workspaceId);
  const regenerate = useRegenerateAgentKey(workspaceId);
  const remove = useRemoveAgent(workspaceId);
  const [adding, setAdding] = useState(false);
  const [atLimit, setAtLimit] = useState(false);
  // A new key and its connect line, shown once and then dropped.
  const [shown, setShown] = useState<AgentMemberKey | null>(null);
  const agents = list.data?.items ?? [];

  const onRegenerate = async (agent: AgentMemberDto) => {
    try {
      const key = await regenerate.mutateAsync(agent.userId);
      regenerate.reset(); // the key lives in `shown` only
      setShown(key);
    } catch {
      toast.error(c.failed);
    }
  };
  const onRemove = async (agent: AgentMemberDto) => {
    try {
      await remove.mutateAsync(agent.userId);
      setAtLimit(false);
      toast.success(c.remove.done(agent.name));
    } catch {
      toast.error(c.failed);
    }
  };

  return (
    <SettingsCard
      icon={<Bot size={16} aria-hidden />}
      title={c.title}
      description={c.subtitle}
      data-testid="agent-members"
      action={
        <button type="button" className="btn btn-line btn-sm" onClick={() => setAdding(true)}>
          {c.add}
        </button>
      }
    >
      {atLimit && (
        <p className="alert-drift" role="alert">
          {BillingSettings ? (
            <>
              {c.limit}{" "}
              <Link href="/settings?section=billing" className="underline">
                {c.upgrade}
              </Link>
            </>
          ) : (
            c.limitFixed
          )}
        </p>
      )}
      {list.isError ? (
        <p className="alert-drift">{c.failed}</p>
      ) : !list.isLoading && agents.length === 0 ? (
        <p>{c.empty}</p>
      ) : (
        <div className="tbl">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="eyebrow text-left">{c.columns.name}</th>
                <th className="eyebrow text-left">{c.columns.team}</th>
                <th className="eyebrow text-left">{c.columns.sponsor}</th>
                <th className="eyebrow text-left">{c.columns.lastUsed}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.userId}>
                  <td>
                    {a.name} <span className="stamp stamp-quiet">{c.tag}</span>
                  </td>
                  <td>{a.teamName ?? ""}</td>
                  <td>{a.sponsorName ?? ""}</td>
                  <td className="caption">{a.lastUsedAt ? formatDistanceToNow(new Date(a.lastUsedAt), { addSuffix: true }) : c.never}</td>
                  <td className="text-right whitespace-nowrap">
                    <Confirm
                      trigger={c.regenerate.action}
                      label={`${c.regenerate.action}, ${a.name}`}
                      title={c.regenerate.title(a.name)}
                      body={c.regenerate.body}
                      confirm={c.regenerate.confirm}
                      // Two at once would show a key the second one already revoked.
                      disabled={regenerate.isPending}
                      onConfirm={() => onRegenerate(a)}
                    />{" "}
                    <Confirm
                      trigger={c.remove.action}
                      label={`${c.remove.action}, ${a.name}`}
                      title={c.remove.title(a.name)}
                      body={c.remove.body}
                      confirm={c.remove.confirm}
                      onConfirm={() => onRemove(a)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <AddAgentDialog
          workspaceId={workspaceId}
          onClose={() => setAdding(false)}
          onAdded={(key) => {
            setAdding(false);
            setAtLimit(false);
            setShown(key);
          }}
          onLimit={() => {
            setAdding(false);
            setAtLimit(true);
          }}
        />
      )}
      {shown && <KeyDialog shown={shown} onClose={() => setShown(null)} />}
    </SettingsCard>
  );
}

function Confirm(props: { trigger: string; label: string; title: string; body: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <button type="button" className="btn btn-line btn-sm" aria-label={props.label} disabled={props.disabled}>
          {props.trigger}
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>{props.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{c.cancel}</AlertDialogCancel>
          <AlertDialogAction onClick={props.onConfirm}>{props.confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AddAgentDialog({
  workspaceId,
  onClose,
  onAdded,
  onLimit,
}: {
  workspaceId: string;
  onClose: () => void;
  onAdded: (key: AgentMemberKey) => void;
  onLimit: () => void;
}) {
  const teams = useTeams(workspaceId).data?.teams ?? [];
  const add = useAddAgent(workspaceId);
  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The default team until one is picked.
  const team = teamId || (teams.find((t) => t.isDefault) ?? teams[0])?.id || "";
  const tooLong = name.trim().length > AGENT_NAME_MAX;

  const submit = async () => {
    setError(null);
    try {
      const key = await add.mutateAsync({ name: name.trim(), teamId: team });
      add.reset(); // the key lives in `shown` only
      if (key) onAdded(key);
    } catch (err) {
      if (isAgentLimitError(err)) onLimit();
      else if (isNameTakenError(err)) setError(c.create.nameTaken);
      else setError(isNotFoundError(err) ? c.teamGone : c.failed);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{c.create.title}</DialogTitle>
          <DialogDescription>{c.create.body}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label={c.create.name}>
            {(id) => <input id={id} className="input" value={name} aria-invalid={tooLong} onChange={(e) => setName(e.target.value)} />}
          </Field>
          {tooLong && <p className="alert-drift">{c.create.nameTooLong}</p>}
          <Field label={c.create.team}>
            {(id) => (
              <select id={id} className="input" value={team} onChange={(e) => setTeamId(e.target.value)}>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {error && <p className="alert-drift" role="alert">{error}</p>}
          <DialogFooter>
            <button type="button" className="btn btn-line" onClick={onClose}>
              {c.cancel}
            </button>
            <button type="submit" className="btn btn-ink" disabled={!name.trim() || tooLong || !team || add.isPending} aria-busy={add.isPending}>
              {c.create.submit}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function KeyDialog({ shown, onClose }: { shown: AgentMemberKey; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      // Missing over plain http (a self-hosted server on a LAN), so this can throw.
      await navigator.clipboard.writeText(shown.connectLine);
      setCopied(true);
    } catch {
      toast.error(c.key.copyFailed);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A stray click outside must not lose a key that is shown only once. */}
      <DialogContent onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{c.key.title}</DialogTitle>
          <DialogDescription>{c.key.body}</DialogDescription>
        </DialogHeader>
        <Code>{shown.connectLine}</Code>
        <DialogFooter>
          <button type="button" className="btn btn-line" onClick={() => void copy()}>
            {copied ? c.key.copied : c.key.copy}
          </button>
          <button type="button" className="btn btn-ink" onClick={onClose}>
            {c.key.done}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="card block p-3 font-mono text-sm break-all ph-no-capture" data-testid="agent-connect-line">
    {children}
  </code>
);
