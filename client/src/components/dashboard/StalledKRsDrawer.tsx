import { X, Sparkles, CheckCircle2, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { useState } from "react";
import { toast } from "sonner";
import { useMutation } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { usePace } from "@/layouts/AppLayout";
import type { StalledKR } from "@/hooks/use-api";

interface StalledKRsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  stalledKRs: StalledKR[];
}

function getInitials(name: string | null): string {
  if (!name) return "?";
  return name.split(" ").map((w) => w[0]).join("").toUpperCase().slice(0, 2);
}

function formatDaysSince(days: number): string {
  if (days < 0) return "Never updated";
  if (days === 0) return "Today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

export function StalledKRsDrawer({ isOpen, onClose, stalledKRs }: StalledKRsDrawerProps) {
  const { currentWorkspace } = useAuth();
  const { openChat } = usePace();
  const [requestedIds, setRequestedIds] = useState<Set<string>>(new Set());

  const checkinMutation = useMutation({
    mutationFn: async (krId: string) => {
      const token = localStorage.getItem("accessToken");
      const res = await fetch(`/api/notifications/request-checkin/${krId}`, {
        method: "POST",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          "x-workspace-id": currentWorkspace?.id ?? "",
        },
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error || "Failed to request check-in");
      }
    },
    onSuccess: (_data, krId) => {
      setRequestedIds((prev) => new Set(prev).add(krId));
      toast.success("Check-in reminder sent to the KR owner");
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const handleAskPace = (kr: StalledKR) => {
    const daysText = kr.daysSinceCheckin < 0 ? "never been updated" : `not been updated in ${kr.daysSinceCheckin} days`;
    const message = `I have a stalled Key Result that needs attention: "${kr.title}" (status: ${kr.status}), owned by ${kr.ownerName ?? "no one"}, and has ${daysText}. Why might this KR be stalled, and what should I do to get it back on track?`;
    onClose();
    openChat(message);
  };

  const handleRequestCheckIn = (kr: StalledKR) => {
    if (!currentWorkspace) return;
    checkinMutation.mutate(kr.id);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-foreground/40 backdrop-blur-sm z-50"
          />

          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 20, stiffness: 300 }}
            className="fixed inset-y-0 right-0 w-full max-w-md bg-card border-l border-border shadow-2xl z-50 flex flex-col"
          >
            {/* Header */}
            <div className="p-6 border-b border-border">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-display font-medium text-foreground">Stalled Key Results</h2>
                <Button variant="ghost" size="icon" onClick={onClose} className="text-muted-foreground hover:text-foreground">
                  <X size={20} />
                </Button>
              </div>

              <div className="bg-(--caution-tint) border border-(--caution-rule) rounded-lg p-3 flex items-start gap-3">
                 <div className="w-5 h-5 rounded-full bg-(--caution-tint) flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles size={12} className="text-(--caution)" />
                 </div>
                 <div>
                    <div className="text-sm font-medium text-(--caution) mb-1">Pace Summary</div>
                    <p className="text-xs text-(--caution) leading-relaxed">
                       {stalledKRs.length === 0
                         ? "All Key Results are active and up to date."
                         : `${stalledKRs.length} Key Result${stalledKRs.length > 1 ? "s" : ""} haven't been updated in 14+ days. Recommended action: schedule a sync or request async updates.`
                       }
                    </p>
                 </div>
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
               {stalledKRs.length === 0 ? (
                 <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                   <CheckCircle2 size={32} className="mb-3 text-(--steady)" />
                   <p className="text-sm font-medium text-muted-foreground">All KRs are active</p>
                   <p className="text-xs mt-1">No stalled Key Results found</p>
                 </div>
               ) : (
                 stalledKRs.map((kr) => {
                   const isStalled = kr.daysSinceCheckin >= 21 || kr.daysSinceCheckin < 0;
                   const alreadyRequested = requestedIds.has(kr.id);
                   return (
                     <div key={kr.id} className="bg-muted border border-border rounded-xl p-4 hover:border-border transition-colors group">
                        <div className="flex justify-between items-start mb-3">
                           <div className="flex items-start gap-3">
                              <Avatar className="w-8 h-8 mt-1">
                                 <AvatarFallback>{getInitials(kr.ownerName)}</AvatarFallback>
                              </Avatar>
                              <div>
                                 <h3 className="text-sm font-medium text-foreground leading-snug mb-1">{kr.title}</h3>
                                 <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                    <span>{kr.ownerName ?? "Unassigned"}</span>
                                    <span>·</span>
                                    <span>Last update {formatDaysSince(kr.daysSinceCheckin)}</span>
                                 </div>
                              </div>
                           </div>
                           <Badge variant="outline" className={isStalled ? "text-(--caution) border-(--caution-rule) bg-(--caution-tint)" : "text-(--drift) border-(--drift-rule) bg-(--drift-tint)"}>
                              {isStalled ? "Stalled" : "Friction Detected"}
                           </Badge>
                        </div>

                        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-border">
                           <Button
                              variant="outline"
                              size="sm"
                              className="flex-1 h-8 text-xs gap-1.5 border-border bg-accent hover:bg-accent/80 text-primary border-(--ed-accent-rule)"
                              onClick={() => handleAskPace(kr)}
                           >
                              <Sparkles size={12} /> Ask Pace
                           </Button>
                           <Button
                              variant="secondary"
                              size="sm"
                              className="flex-1 h-8 text-xs gap-1.5 bg-muted hover:bg-muted text-foreground"
                              onClick={() => handleRequestCheckIn(kr)}
                              disabled={checkinMutation.isPending || alreadyRequested}
                           >
                              {checkinMutation.isPending && checkinMutation.variables === kr.id ? (
                                <><Loader2 size={12} className="animate-spin" /> Sending...</>
                              ) : alreadyRequested ? (
                                <><CheckCircle2 size={12} className="text-(--steady)" /> Sent</>
                              ) : (
                                <><CheckCircle2 size={12} /> Request check-in</>
                              )}
                           </Button>
                        </div>
                     </div>
                   );
                 })
               )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
