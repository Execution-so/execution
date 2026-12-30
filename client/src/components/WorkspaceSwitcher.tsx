import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuGroup,
  DropdownMenuShortcut
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  ChevronsUpDown,
  Plus,
  Settings,
  CreditCard,
  Users,
  LogOut,
  Building,
  Zap,
  Loader2,
  Check,
  Sparkles
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { useCreateWorkspace } from "@/hooks/use-api";
import { openUpgrade, useWorkspaceLocked } from "@/edition";
import { TIER_NAMES } from "@shared/tiers";
import { Link, useLocation } from "wouter";

// Color palettes for workspaces
const colorPalettes = [
  { color: "text-primary", bg: "bg-primary/20", border: "border-primary/20" },
  { color: "text-(--steady)", bg: "bg-(--steady-tint)", border: "border-(--steady-rule)" },
  { color: "text-(--caution)", bg: "bg-(--caution-tint)", border: "border-(--caution-rule)" },
  { color: "text-(--drift)", bg: "bg-(--drift-tint)", border: "border-(--drift-rule)" },
  { color: "text-primary", bg: "bg-primary/20", border: "border-primary/20" },
  { color: "text-primary", bg: "bg-primary/20", border: "border-primary/20" },
];

function getWorkspaceColor(index: number) {
  return colorPalettes[index % colorPalettes.length];
}

function getWorkspaceInitials(name: string) {
  const words = name.split(" ");
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function WorkspaceSwitcher({ trigger }: { trigger?: "wsrow" } = {}) {
  const { workspaces, currentWorkspace, setCurrentWorkspace, logout, refreshWorkspaces } = useAuth();
  const [, setLocation] = useLocation();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const createWorkspace = useCreateWorkspace();

  const handleLogout = async () => {
    await logout();
    setLocation("/login");
  };

  const handleCreateWorkspace = async () => {
    if (!newWorkspaceName.trim()) return;

    try {
      const result = await createWorkspace.mutateAsync({ name: newWorkspaceName.trim() });
      await refreshWorkspaces();
      // Auto-switch to the newly created workspace so the user sees the TrialBanner
      if (result?.workspace) {
        setCurrentWorkspace(result.workspace);
      }
      setNewWorkspaceName("");
      setIsCreateOpen(false);
    } catch (error) {
      console.error("Failed to create workspace:", error);
    }
  };

  const locked = useWorkspaceLocked();
  const isOwnerAnywhere = workspaces.some((w: { role?: string }) => w.role === "owner");

  // If no workspaces, show create prompt (for owners) or a message (for non-owners)
  if (!workspaces.length) {
    if (!isOwnerAnywhere) {
      return (
        <div className="p-4 mb-2 mx-2">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center border border-dashed border-border text-muted-foreground">
              <Building size={16} />
            </div>
            <div className="text-left">
              <div className="text-sm font-medium text-foreground leading-none">No workspaces</div>
              <div className="text-[10px] text-muted-foreground mt-1">Ask your admin for an invitation</div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <>
        <div
          onClick={() => setIsCreateOpen(true)}
          className="p-4 mb-2 cursor-pointer hover:bg-muted transition-colors rounded-lg mx-2 flex items-center justify-between group"
        >
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center border border-dashed border-border text-muted-foreground">
              <Plus size={16} />
            </div>
            <div className="text-left">
              <div className="text-sm font-medium text-foreground leading-none">Create Workspace</div>
              <div className="text-[10px] text-muted-foreground mt-1">Get started</div>
            </div>
          </div>
        </div>

        <CreateWorkspaceDialog
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          name={newWorkspaceName}
          onNameChange={setNewWorkspaceName}
          onSubmit={handleCreateWorkspace}
          isLoading={createWorkspace.isPending}
        />
      </>
    );
  }

  const activeWorkspace = currentWorkspace || workspaces[0];
  const activeIndex = workspaces.findIndex(w => w.id === activeWorkspace?.id);
  const activeColors = getWorkspaceColor(activeIndex >= 0 ? activeIndex : 0);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {trigger === "wsrow" ? (
            <button type="button" className="wsrow" data-testid="wsrow">
              <span className="truncate">{activeWorkspace?.name || "Workspace"}</span>
              <ChevronsUpDown size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="w-full text-left p-4 mb-2 cursor-pointer hover:bg-muted transition-colors rounded-lg mx-2 flex items-center justify-between group bg-transparent border-0"
            >
              <div className="flex items-center gap-3">
                <div className={cn(
                  "w-8 h-8 rounded-lg flex items-center justify-center border font-bold font-display text-sm",
                  activeColors.bg,
                  activeColors.border,
                  activeColors.color
                )}>
                  {activeIndex === 0 ? (
                    <Zap size={18} strokeWidth={3} />
                  ) : (
                    getWorkspaceInitials(activeWorkspace?.name || "")
                  )}
                </div>
                <div className="text-left">
                  <div className="text-sm font-bold text-foreground leading-none truncate max-w-[140px]">
                    {activeWorkspace?.name || "Workspace"}
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-1 group-hover:text-muted-foreground capitalize">
                    {locked ? "Read-only" : activeWorkspace?.trialEndsAt && !activeWorkspace.trialConverted ? "Team trial" : (activeWorkspace?.plan || "beta") + " Plan"}
                  </div>
                </div>
              </div>
              <ChevronsUpDown size={16} className="text-muted-foreground group-hover:text-foreground transition-colors" />
            </button>
          )}
        </DropdownMenuTrigger>

        <DropdownMenuContent className="w-56 bg-popover border-border text-popover-foreground" align="start">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Switch Workspace</DropdownMenuLabel>

          <DropdownMenuGroup>
            {workspaces.map((workspace, index) => {
              const colors = getWorkspaceColor(index);
              const isActive = workspace.id === activeWorkspace?.id;

              return (
                <DropdownMenuItem
                  key={workspace.id}
                  className="focus:bg-muted cursor-pointer"
                  onClick={() => setCurrentWorkspace(workspace)}
                >
                  <div className={cn(
                    "w-6 h-6 rounded flex items-center justify-center border font-bold text-xs mr-2",
                    colors.bg,
                    colors.border,
                    colors.color
                  )}>
                    {index === 0 ? <Zap size={14} strokeWidth={3} /> : getWorkspaceInitials(workspace.name)}
                  </div>
                  <span className="truncate flex-1">{workspace.name}</span>
                  {isActive && <Check size={14} className="ml-2 text-primary" />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>

          <DropdownMenuSeparator className="bg-border" />

          {isOwnerAnywhere && (
            <DropdownMenuItem
              className="focus:bg-muted cursor-pointer"
              onClick={() => setIsCreateOpen(true)}
            >
              <Plus className="mr-2 h-4 w-4" />
              <span>Create New Workspace</span>
            </DropdownMenuItem>
          )}

          <DropdownMenuSeparator className="bg-border" />

          <Link href="/settings">
            <DropdownMenuItem className="focus:bg-muted cursor-pointer">
              <Settings className="mr-2 h-4 w-4" />
              <span>Settings</span>
            </DropdownMenuItem>
          </Link>
          <Link href="/settings?section=team-members">
            <DropdownMenuItem className="focus:bg-muted cursor-pointer">
              <Users className="mr-2 h-4 w-4" />
              <span>Members</span>
            </DropdownMenuItem>
          </Link>
          <Link href="/settings?section=billing">
            <DropdownMenuItem className="focus:bg-muted cursor-pointer">
              <CreditCard className="mr-2 h-4 w-4" />
              <span>Billing</span>
            </DropdownMenuItem>
          </Link>

          <DropdownMenuSeparator className="bg-border" />

          <DropdownMenuItem
            className="focus:bg-(--drift-tint) focus:text-(--drift) cursor-pointer text-(--drift)"
            onClick={handleLogout}
          >
            <LogOut className="mr-2 h-4 w-4" />
            <span>Log out</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateWorkspaceDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        name={newWorkspaceName}
        onNameChange={setNewWorkspaceName}
        onSubmit={handleCreateWorkspace}
        isLoading={createWorkspace.isPending}
      />
    </>
  );
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  name,
  onNameChange,
  onSubmit,
  isLoading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  onNameChange: (name: string) => void;
  onSubmit: () => void;
  isLoading: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border text-foreground">
        <DialogHeader>
          <DialogTitle>Create a new workspace</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Workspaces help you organize your teams and projects.
          </DialogDescription>
        </DialogHeader>

        <div className="py-4 space-y-4">
          <div>
            <label className="text-sm font-medium text-muted-foreground mb-2 block">
              Workspace name
            </label>
            <Input
              placeholder="Acme Inc."
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              disabled={isLoading}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim()) {
                  onSubmit();
                }
              }}
            />
          </div>

          {/* Only the edition that sells plans starts a workspace on a trial. */}
          {openUpgrade && (
            <div
              className="rounded-lg border border-(--ed-accent-rule) bg-(--ed-accent-tint) p-3"
              data-testid="new-workspace-trial-note"
            >
              <div className="flex items-start gap-2">
                <Sparkles className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                <div className="text-xs text-primary/80 space-y-1">
                  <p>
                    This workspace starts with a{" "}
                    <strong className="text-primary">14 day {TIER_NAMES.pro} trial</strong>. After the trial it
                    becomes read-only until an owner or admin picks a plan. Without a plan, workspace data may be deleted after at least 90 days.
                  </p>
                  <p className="text-primary/60">Each workspace has its own plan.</p>
                </div>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            className="text-muted-foreground hover:text-foreground hover:bg-muted"
          >
            Cancel
          </Button>
          <Button
            onClick={onSubmit}
            disabled={!name.trim() || isLoading}
            className="bg-primary hover:bg-primary/90"
          >
            {isLoading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Creating...
              </>
            ) : (
              "Create Workspace"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
