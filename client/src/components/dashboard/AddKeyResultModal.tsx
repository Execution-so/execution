import posthog from "posthog-js";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { useCreateKeyResultForObjective, useInviteMember } from "@/hooks/use-api";
import { toastInviteLink } from "@/components/settings/invite-toast";
import { useAuth } from "@/context/AuthContext";
import { useParentKrLink, type KrRef } from "@/edition";

interface AddKeyResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  planId: string;
  objectiveId: string;
  objectiveTitle: string;
  teamId?: string | null;
}

export function AddKeyResultModal({ isOpen, onClose, workspaceId, planId, objectiveId, objectiveTitle, teamId }: AddKeyResultModalProps) {
  const { user, currentWorkspace } = useAuth();
  // The goal owner invite: asked of the people who can invite, owners and admins.
  const canInvite = ["owner", "admin"].includes(currentWorkspace?.role ?? "");
  const [ownerEmail, setOwnerEmail] = useState("");
  const inviteOwner = useInviteMember(workspaceId);
  const [title, setTitle] = useState("");
  const [unit, setUnit] = useState("");
  const [baseline, setBaseline] = useState("0");
  const [target, setTarget] = useState("");
  const [parent, setParent] = useState<KrRef | null>(null);

  const createKr = useCreateKeyResultForObjective(workspaceId, planId, objectiveId);
  const parentLink = useParentKrLink(workspaceId, teamId);
  const parentMissing = !!parentLink?.required && !parent;

  const resetForm = () => {
    setTitle("");
    setUnit("");
    setBaseline("0");
    setTarget("");
    setParent(null);
    setOwnerEmail("");
  };

  // Sent only once the Key Result exists: the invitation names it. The person
  // creating it stays its owner until the invited one joins.
  //
  // mutateAsync, not mutate with callbacks: this dialog unmounts as soon as the
  // Key Result is created, and callbacks handed to mutate() die with it.
  const inviteOwnerOf = (keyResultId: string, email: string) =>
    inviteOwner.mutateAsync({ email, keyResultIds: [keyResultId] }).then(
      (result) => {
        // A server with no email hands the link over in its own toast.
        if (!toastInviteLink(result, email)) {
          toast.success(`Invitation sent to ${email}. They become the owner when they join.`);
        }
      },
      (err: Error) =>
        toast.error(
          // apiRequest words a failure as "<status>: <message>". 409: already a member.
          err.message.startsWith("409")
            ? `${email} is already in this workspace, so no invitation was sent. The Key Result's own page can make them its owner.`
            : `The invitation to ${email} could not be sent. The Key Result was added and is yours for now.`,
        ),
    );

  const handleSubmit = () => {
    if (title.trim().length < 2) {
      toast.error("Key result title must be at least 2 characters.");
      return;
    }
    if (!target || isNaN(Number(target))) {
      toast.error("Please enter a valid target number.");
      return;
    }
    if (parentLink && parentMissing) {
      toast.error(parentLink.missing(title.trim()));
      return;
    }
    const invitedOwner = canInvite ? ownerEmail.trim() : "";
    if (invitedOwner && !z.string().email().safeParse(invitedOwner).success) {
      toast.error("Enter the owner's email address, or leave it empty.");
      return;
    }

    createKr.mutate(
      {
        title: title.trim(),
        unit: unit.trim() || undefined,
        baseline: Number(baseline) || 0,
        target: Number(target),
        ownerId: user!.id,
      },
      {
        onSuccess: (data: { keyResult: { id: string } }) => {
          posthog.capture("key_result_created", { title: title.trim(), unit: unit.trim() || "count" });
          if (invitedOwner && data?.keyResult?.id) void inviteOwnerOf(data.keyResult.id, invitedOwner);
          // The link gives the success toast, saying whether it was made.
          if (parentLink && parent && data?.keyResult?.id) void parentLink.link(data.keyResult.id, parent, true);
          else toast.success("Key result added");
          resetForm();
          onClose();
        },
        onError: (err: Error) => {
          toast.error(err.message || "Failed to create key result");
        },
      }
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) { resetForm(); onClose(); } }}>
      <DialogContent className="sm:max-w-[540px] bg-card border-border text-foreground p-0 gap-0 overflow-hidden">
        <DialogHeader className="p-6 border-b border-border">
          <DialogTitle className="text-xl font-medium">Add Key Result</DialogTitle>
          <p className="text-sm text-muted-foreground mt-1">
            For <span className="text-foreground font-medium">{objectiveTitle}</span>
          </p>
        </DialogHeader>

        <div className="p-6 space-y-6">
          <div className="space-y-2">
            <label htmlFor="add-key-result-title" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Title</label>
            <Input
              id="add-key-result-title"
              placeholder="e.g., Reduce monthly churn rate from 5% to 2%"
              className="bg-muted border-border text-foreground"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="add-key-result-unit" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Unit</label>
            <Select value={unit || "count"} onValueChange={setUnit}>
              <SelectTrigger id="add-key-result-unit" className="bg-muted border-border text-foreground">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-muted border-border">
                <SelectItem value="count">Count (1, 2, 3...)</SelectItem>
                <SelectItem value="%">Percentage (%)</SelectItem>
                <SelectItem value="$">Currency ($)</SelectItem>
                <SelectItem value="users">Users</SelectItem>
                <SelectItem value="points">Points / Score</SelectItem>
                <SelectItem value="days">Days</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex gap-4">
            <div className="flex-1 space-y-2">
              <label htmlFor="add-key-result-baseline" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Baseline</label>
              <Input
                id="add-key-result-baseline"
                type="number"
                placeholder="0"
                className="bg-muted border-border text-foreground"
                value={baseline}
                onChange={(e) => setBaseline(e.target.value)}
              />
            </div>
            <div className="flex-1 space-y-2">
              <label htmlFor="add-key-result-target" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Target</label>
              <Input
                id="add-key-result-target"
                type="number"
                placeholder="100"
                className="bg-muted border-border text-foreground"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </div>
          </div>

          {canInvite && (
            <div className="space-y-2">
              <label
                htmlFor="add-key-result-owner-email"
                className="text-xs font-bold text-muted-foreground uppercase tracking-wider"
              >
                Who owns this Key Result?
              </label>
              <Input
                id="add-key-result-owner-email"
                type="email"
                autoComplete="off"
                className="bg-muted border-border text-foreground"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">
                Leave it empty and it is yours. The email address of someone who is not here yet sends them an
                invitation in your name, and they become the owner when they join.
              </p>
            </div>
          )}

          {parentLink && <parentLink.Field title={title} value={parent} onChange={setParent} />}
        </div>

        <div className="p-6 border-t border-border flex justify-end gap-3 bg-card">
          <Button variant="ghost" onClick={() => { resetForm(); onClose(); }} className="text-muted-foreground hover:text-foreground hover:bg-muted">
            Cancel
          </Button>
          <Button
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium px-8"
            onClick={handleSubmit}
            disabled={createKr.isPending || title.trim().length < 2 || !target || parentMissing}
          >
            {createKr.isPending && <Loader2 size={16} className="animate-spin mr-2" />}
            Create
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
