import { useLocation } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { Loader2, GitCommitHorizontal } from "lucide-react";
import posthog from "posthog-js";
import { useUnmappedCommits, type UnmappedCommitItem } from "@/hooks/use-unmapped-commits";

function Avatar({ item }: { item: UnmappedCommitItem }) {
  if (item.authorAvatarUrl) {
    return (
      <img
        src={item.authorAvatarUrl}
        alt={item.authorLogin ?? "author"}
        className="w-6 h-6 rounded-full shrink-0 border border-border"
      />
    );
  }
  const initials = (item.authorLogin ?? "?").slice(0, 2).toUpperCase();
  return (
    <div className="w-6 h-6 rounded-full bg-muted text-[10px] text-muted-foreground flex items-center justify-center shrink-0">
      {initials}
    </div>
  );
}

export function UnmappedCommitsCard() {
  const [, navigate] = useLocation();
  const { data, isLoading } = useUnmappedCommits(5);

  const handleRowClick = (item: UnmappedCommitItem) => {
    posthog.capture("unmapped_commit_clicked", { hasUrl: !!item.commitUrl });
    if (item.commitUrl) window.open(item.commitUrl, "_blank", "noopener");
  };

  const handleViewAll = () => {
    posthog.capture("unmapped_commits_view_all_clicked");
    navigate("/commit-mappings");
  };

  // The query is disabled until a workspace is loaded (and may also resolve
  // with `data: undefined` on error). In that state `isLoading` is false, so
  // the JSX must NOT fall through to a list render that assumes data exists.
  const items = data?.items ?? [];
  const emptyCopy = (() => {
    if (!data) return null;
    if (!data.hasInstallation) {
      return {
        text: "Connect GitHub to see commits outside the strategy.",
        cta: { label: "Connect →", onClick: () => navigate("/settings?tab=integrations") },
      };
    }
    if (items.length === 0 && data.totalRecentCommits === 0) {
      return { text: "No recent commits from connected repos." };
    }
    if (items.length === 0) {
      return { text: "All recent commits are mapped to initiatives ✓" };
    }
    return null;
  })();

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="flex items-center gap-3 mb-6">
        <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center text-primary">
          <GitCommitHorizontal size={16} />
        </div>
        <div className="flex-1">
          <h3 className="font-medium text-foreground leading-tight">Unmapped commits</h3>
          <p className="text-xs text-muted-foreground">Work outside the strategy (last 14 days)</p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 size={20} className="animate-spin text-primary" />
        </div>
      ) : emptyCopy ? (
        <div className="text-sm text-muted-foreground py-6 text-center">
          <div>{emptyCopy.text}</div>
          {emptyCopy.cta && (
            <button
              onClick={emptyCopy.cta.onClick}
              className="text-xs text-primary hover:text-primary mt-2 transition-colors"
            >
              {emptyCopy.cta.label}
            </button>
          )}
        </div>
      ) : items.length === 0 ? null : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              onClick={() => handleRowClick(item)}
              className="flex items-center gap-3 p-3 rounded-lg bg-muted border border-border hover:border-border transition-colors cursor-pointer"
              data-testid={`unmapped-commit-row-${item.id}`}
            >
              <Avatar item={item} />
              <div className="flex-1 min-w-0">
                <div className="text-sm text-foreground truncate">{item.message}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {item.repo}
                  {item.branch ? ` · ${item.branch}` : ""}
                  {" · "}
                  {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <button
        onClick={handleViewAll}
        className="mt-4 text-xs text-muted-foreground hover:text-muted-foreground transition-colors w-full text-center"
      >
        Review mappings in Pull Requests →
      </button>
    </div>
  );
}
