import {
  Bell,
  CheckCircle2,
  MessageSquare,
  UserPlus,
  Loader2,
  AlertTriangle,
  TrendingDown,
  Bot,
  CreditCard,
  Mail,
  Clock,
  Zap,
  ShieldAlert,
  Eye,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useState, useCallback, useRef } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { formatDistanceToNow } from "date-fns";
import { hrefForNotification } from "@/lib/entity-href";

interface Notification {
  id: string;
  type: string;
  title: string;
  message: string | null;
  isRead: boolean;
  createdAt: string;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
}

const NOTIFICATION_ICON_MAP: Record<string, { icon: typeof Bell; color: string }> = {
  mention: { icon: MessageSquare, color: "bg-primary" },
  assignment: { icon: UserPlus, color: "bg-primary" },
  comment: { icon: MessageSquare, color: "bg-primary" },
  checkin_reminder: { icon: Clock, color: "bg-(--caution)" },
  initiative_overdue: { icon: AlertTriangle, color: "bg-(--drift)" },
  initiative_blocked: { icon: ShieldAlert, color: "bg-(--drift)" },
  kr_at_risk: { icon: TrendingDown, color: "bg-(--caution)" },
  pulse_insight: { icon: Zap, color: "bg-(--steady)" },
  pulse_urgent: { icon: AlertTriangle, color: "bg-(--drift)" },
  billing: { icon: CreditCard, color: "bg-primary" },
  invitation: { icon: Mail, color: "bg-primary" },
  agent_action_proposed: { icon: Bot, color: "bg-primary" },
  watch_rule_fired: { icon: Eye, color: "bg-(--caution)" },
  agent_action_completed: { icon: CheckCircle2, color: "bg-(--steady)" },
  agent_action_failed: { icon: AlertTriangle, color: "bg-(--drift)" },
  token_budget_warning: { icon: CreditCard, color: "bg-(--caution)" },
  token_budget_exhausted: { icon: CreditCard, color: "bg-(--drift)" },
};

const PAGE_SIZE = 20;

export function NotificationsPopover() {
  const { accessToken } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [open, setOpen] = useState(false);
  const [initialLoaded, setInitialLoaded] = useState(false);
  const offsetRef = useRef(0);

  const fetchNotifications = useCallback(
    async (offset: number, append = false) => {
      if (!accessToken) return;
      setLoading(true);
      try {
        const res = await fetch(
          `/api/notifications?limit=${PAGE_SIZE}&offset=${offset}`,
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          }
        );
        if (!res.ok) return;
        const { data } = await res.json();
        const fetched: Notification[] = data.notifications ?? [];
        if (append) {
          setNotifications((prev) => [...prev, ...fetched]);
        } else {
          setNotifications(fetched);
          setUnreadCount(data.unreadCount ?? 0);
        }
        setHasMore(data.hasMore ?? false);
        offsetRef.current = offset + fetched.length;
      } catch {
        // silently fail
      } finally {
        setLoading(false);
      }
    },
    [accessToken]
  );

  const handleOpenChange = (isOpen: boolean) => {
    setOpen(isOpen);
    if (isOpen) {
      offsetRef.current = 0;
      fetchNotifications(0);
      setInitialLoaded(true);
    }
  };

  const handleLoadMore = () => {
    fetchNotifications(offsetRef.current, true);
  };

  const handleMarkAllRead = async () => {
    if (!accessToken) return;
    try {
      await fetch("/api/notifications/mark-all-read", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      // silently fail
    }
  };

  const handleMarkOneRead = async (notificationId: string) => {
    if (!accessToken) return;
    try {
      await fetch(`/api/notifications/${notificationId}/read`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // silently fail
    }
  };

  const getIconInfo = (type: string) =>
    NOTIFICATION_ICON_MAP[type] ?? { icon: Bell, color: "bg-muted-foreground" };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={
            unreadCount > 0
              ? `Notifications, ${unreadCount} unread`
              : "Notifications"
          }
          className="relative text-muted-foreground hover:text-foreground"
        >
          <Bell size={20} />
          {unreadCount > 0 && (
            <span className="absolute top-2 right-2 w-2 h-2 bg-(--drift) rounded-full ring-2 ring-background" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[380px] p-0 bg-popover border-border shadow-xl"
      >
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h4 className="font-medium text-foreground">Notifications</h4>
          {unreadCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto p-0 text-xs text-primary hover:text-primary/80 hover:bg-transparent"
              onClick={handleMarkAllRead}
            >
              Mark all as read
            </Button>
          )}
        </div>

        <ScrollArea className="h-[400px]">
          <div className="divide-y divide-border">
            {notifications.length === 0 && !loading && (
              <div className="p-8 text-center text-sm text-muted-foreground">
                No notifications yet
              </div>
            )}

            {notifications.map((notification) => {
              const { icon: Icon, color } = getIconInfo(notification.type);
              const href = hrefForNotification(notification);
              const rowClassName = cn(
                "p-4 flex gap-3 hover:bg-muted transition-colors cursor-pointer",
                !notification.isRead && "bg-muted/50"
              );
              const onRowClick = () => {
                if (!notification.isRead) handleMarkOneRead(notification.id);
              };
              const body = (
                <>
                  <div className="relative shrink-0">
                    <div
                      className={cn(
                        "w-9 h-9 rounded-full flex items-center justify-center text-primary-foreground",
                        color
                      )}
                    >
                      <Icon size={16} />
                    </div>
                  </div>
                  <div className="flex-1 space-y-1">
                    <p className="text-sm text-muted-foreground leading-snug">
                      <span className="font-medium text-foreground">
                        {notification.title}
                      </span>
                      {notification.message && (
                        <span className="block mt-0.5 text-muted-foreground">
                          {notification.message}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(notification.createdAt), {
                        addSuffix: true,
                      })}
                    </p>
                  </div>
                  {!notification.isRead && (
                    <div className="w-2 h-2 rounded-full bg-primary mt-2 shrink-0" />
                  )}
                </>
              );

              if (href) {
                return (
                  <Link key={notification.id} href={href} asChild onClick={onRowClick}>
                    <a
                      href={href}
                      className={cn(rowClassName, "text-inherit no-underline")}
                    >
                      {body}
                    </a>
                  </Link>
                );
              }
              return (
                <div key={notification.id} className={rowClassName} onClick={onRowClick}>
                  {body}
                </div>
              );
            })}

            {loading && (
              <div className="p-4 flex justify-center">
                <Loader2 size={16} className="animate-spin text-muted-foreground" />
              </div>
            )}

            {hasMore && !loading && (
              <div className="p-2 text-center">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-xs text-muted-foreground hover:text-foreground"
                  onClick={handleLoadMore}
                >
                  Load more
                </Button>
              </div>
            )}
          </div>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
