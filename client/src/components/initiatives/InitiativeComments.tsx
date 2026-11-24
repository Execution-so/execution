import { useEffect, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Loader2, MessageSquare, PenSquare, Reply } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { tokens } from "@/lib/design-tokens";
import { initiativeDetailCopy } from "@/lib/copy/initiativeDetail";
import type { InitiativeComment } from "@shared/schema";

interface CommentWithUser extends InitiativeComment {
  user: { id: string; fullName: string; avatarUrl: string | null };
}

interface Props {
  workspaceId: string;
  initiativeId: string;
  comments: CommentWithUser[];
  currentUserId: string;
  currentUser: { id: string; fullName: string; avatarUrl: string | null };
  canReply?: boolean;
  onPost: (content: string) => Promise<void>;
  onPostReply: (parentId: string, content: string) => Promise<void>;
  onDelete: (commentId: string) => Promise<void>;
}

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export function InitiativeComments({
  comments,
  currentUser,
  canReply = true,
  onPost,
  onPostReply,
}: Props) {
  const isEmpty = comments.length === 0;

  // When empty, composer is always visible (no toggle). When there are comments,
  // the composer starts hidden behind a "Write an update" button.
  const [showCommentInput, setShowCommentInput] = useState(isEmpty);
  const [commentText, setCommentText] = useState("");
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const composerRef = useRef<HTMLTextAreaElement>(null);

  // Auto-focus composer only when there are no comments (empty state).
  useEffect(() => {
    if (isEmpty && composerRef.current) {
      composerRef.current.focus();
    }
  }, [isEmpty]);

  // Build lookup of replies keyed by parentCommentId.
  const topLevelComments = comments.filter((c) => !c.parentCommentId);
  const repliesByParent: Record<string, CommentWithUser[]> = {};
  for (const c of comments) {
    if (c.parentCommentId) {
      if (!repliesByParent[c.parentCommentId]) {
        repliesByParent[c.parentCommentId] = [];
      }
      repliesByParent[c.parentCommentId].push(c);
    }
  }

  async function handlePostComment() {
    const text = commentText.trim();
    if (!text || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onPost(text);
      setCommentText("");
      setShowCommentInput(false);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handlePostReply(parentId: string) {
    const text = replyText.trim();
    if (!text || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onPostReply(parentId, text);
      setReplyText("");
      setReplyingTo(null);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div>
      {/* Section heading */}
      <div className="flex items-center gap-2 mb-4">
        <MessageSquare size={16} style={{ color: tokens.fg[4] }} />
        <h3
          style={{
            font: "600 13px/1 Inter, system-ui",
            color: tokens.fg[3],
          }}
        >
          Updates
        </h3>
        {comments.length > 0 && (
          <span className="text-xs" style={{ color: tokens.fg.muted }}>
            ({comments.length})
          </span>
        )}
      </div>

      {/* Composer - always visible when empty; toggle when there are comments */}
      {showCommentInput ? (
        <div className="flex gap-3 mb-6">
          <Avatar className="w-8 h-8 shrink-0">
            <AvatarImage src={currentUser.avatarUrl ?? undefined} />
            <AvatarFallback className="bg-(--ed-accent-tint) text-primary text-xs">
              {currentUser.fullName ? getInitials(currentUser.fullName) : "?"}
            </AvatarFallback>
          </Avatar>
          <div className="flex-1 space-y-2">
            <div
              style={{
                background: tokens.bg.subtle,
                border: `1px solid ${tokens.border.default}`,
                borderRadius: 8,
              }}
            >
              <Textarea
                ref={composerRef}
                aria-label="Add a comment to this initiative"
                placeholder={initiativeDetailCopy.empty.commentsPlaceholder}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                className="min-h-[80px] border-0 bg-transparent text-sm resize-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
                style={{ color: tokens.fg[2] }}
              />
            </div>
            <div className="flex items-center gap-2 justify-end">
              {!isEmpty && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-xs text-muted-foreground"
                  onClick={() => {
                    setShowCommentInput(false);
                    setCommentText("");
                  }}
                >
                  Cancel
                </Button>
              )}
              <Button
                size="sm"
                disabled={!commentText.trim() || isSubmitting}
                className="text-xs bg-primary hover:bg-primary/90 text-primary-foreground"
                onClick={handlePostComment}
              >
                {isSubmitting ? (
                  <Loader2 className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Post
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setShowCommentInput(true)}
          className="w-full py-3 rounded-lg hover:bg-muted hover:border-foreground/20 transition-all text-muted-foreground hover:text-foreground text-sm font-medium flex items-center justify-center gap-2 group mb-6"
          style={{
            border: `1px solid ${tokens.border.default}`,
            background: tokens.bg.subtle,
          }}
        >
          <PenSquare size={14} className="group-hover:text-primary transition-colors" />
          Write an update
        </button>
      )}

      {/* Comment list */}
      {topLevelComments.length > 0 && (
        <div className="space-y-4">
          {topLevelComments.map((comment) => (
            <div key={comment.id}>
              {/* Top-level comment */}
              <div className="flex gap-3 group/comment">
                <Avatar className="w-8 h-8 shrink-0">
                  <AvatarImage src={comment.user.avatarUrl ?? undefined} />
                  <AvatarFallback className="bg-muted text-foreground text-xs">
                    {getInitials(comment.user.fullName)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className="text-sm font-medium"
                      style={{ color: tokens.fg[1] }}
                    >
                      {comment.user.fullName}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(comment.createdAt), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>
                  <p
                    className="text-sm whitespace-pre-wrap"
                    style={{ color: tokens.fg[3] }}
                  >
                    {comment.content}
                  </p>
                  {canReply && (
                    <button
                      type="button"
                      aria-label={`Reply to ${comment.user.fullName}`}
                      onClick={() => {
                        setReplyingTo(comment.id);
                        setReplyText("");
                      }}
                      className="flex items-center gap-1 mt-1.5 text-xs text-muted-foreground hover:text-foreground opacity-0 group-hover/comment:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      <Reply size={12} />
                      Reply
                    </button>
                  )}
                </div>
              </div>

              {/* Replies */}
              {repliesByParent[comment.id]?.map((reply) => (
                <div
                  key={reply.id}
                  data-testid="comment-reply"
                  className="mt-3 pl-3"
                  style={{
                    marginLeft: 40,
                    borderLeft: `2px solid ${tokens.border.default}`,
                    paddingLeft: 12,
                  }}
                >
                  <div className="flex gap-3">
                    <Avatar className="w-6 h-6 shrink-0">
                      <AvatarImage src={reply.user.avatarUrl ?? undefined} />
                      <AvatarFallback className="bg-muted text-foreground text-[10px]">
                        {getInitials(reply.user.fullName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span
                          className="text-sm font-medium"
                          style={{ color: tokens.fg[1] }}
                        >
                          {reply.user.fullName}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {formatDistanceToNow(new Date(reply.createdAt), {
                            addSuffix: true,
                          })}
                        </span>
                      </div>
                      <p
                        className="text-sm whitespace-pre-wrap"
                        style={{ color: tokens.fg[3] }}
                      >
                        {reply.content}
                      </p>
                    </div>
                  </div>
                </div>
              ))}

              {/* Reply composer */}
              {replyingTo === comment.id && (
                <div
                  className="mt-3 pl-3"
                  style={{
                    marginLeft: 40,
                    borderLeft: `2px solid ${tokens.border.default}`,
                    paddingLeft: 12,
                  }}
                >
                  <div className="flex gap-3">
                    <Avatar className="w-6 h-6 shrink-0">
                      <AvatarImage src={currentUser.avatarUrl ?? undefined} />
                      <AvatarFallback className="bg-(--ed-accent-tint) text-primary text-[10px]">
                        {currentUser.fullName
                          ? getInitials(currentUser.fullName)
                          : "?"}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 space-y-2">
                      <div
                        style={{
                          background: tokens.bg.subtle,
                          border: `1px solid ${tokens.border.default}`,
                          borderRadius: 8,
                        }}
                      >
                        <Textarea
                          autoFocus
                          aria-label="Write a reply"
                          placeholder="Write a reply..."
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          className="min-h-[60px] border-0 bg-transparent text-sm resize-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
                          style={{ color: tokens.fg[2] }}
                        />
                      </div>
                      <div className="flex items-center gap-2 justify-end">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-xs text-muted-foreground h-6"
                          onClick={() => setReplyingTo(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          disabled={!replyText.trim() || isSubmitting}
                          className="text-xs bg-primary hover:bg-primary/90 text-primary-foreground h-6"
                          onClick={() => handlePostReply(comment.id)}
                        >
                          Reply
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
