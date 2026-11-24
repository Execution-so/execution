import { X, Sparkles, CheckCircle2, Loader2, ClipboardCheck } from "lucide-react";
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

interface CheckinComplianceDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  stalledKRs: StalledKR[];
}

function getInitials(name: string | null): string {
  if (!name) return "?";
  return name.split(" ").map((w) => w[0]).join("").toUpperCase().slice(0, 2);
}

function formatDaysSince(days: number): string {
  if (days < 0) return "Never";
  if (days === 0) return "Today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

export function CheckinComplianceDrawer({ isOpen, onClose, stalledKRs }: CheckinComplianceDrawerProps) {
  const { currentWorkspace } = useAuth();
  const { openChat } = usePace();
  const [requestedIds, setRequestedIds] = useState<Set<string>>(new Set());
  const [isSendingAll, setIsSendingAll] = useState(false);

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
      toast.success("Check-in reminder sent");
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const handleAskPace = () => {
    const complianceRate = stalledKRs.length > 0 ? `${stalledKRs.length} KRs are missing recent check-ins` : "check-in compliance is low";
    const message = `Our ${complianceRate}. How can we improve our check-in cadence and ensure teams are regularly updating their Key Results?`;
    onClose();
    openChat(message);
  };

  const handleSendAllReminders = async () => {
    if (!currentWorkspace) return;
    setIsSendingAll(true);
    const unsentKRs = stalledKRs.filter((kr) => !requestedIds.has(kr.id));
    for (const kr of unsentKRs) {
      try {
        await checkinMutation.mutateAsync(kr.id);
      } catch {
        // individual errors handled by mutation onError
      }
    }
    setIsSendingAll(false);
    toast.success(`Reminders sent to ${unsentKRs.length} KR owner${unsentKRs.length !== 1 ? "s" : ""}`);
  };

  const allSent = stalledKRs.length > 0 && stalledKRs.every((kr) => requestedIds.has(kr.id));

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
                <h2 className="text-xl font-display font-medium text-foreground">Check-in Compliance</h2>
                <Button variant="ghost" size="icon" onClick={onClose} className="text-muted-foreground hover:text-foreground">
                  <X size={20} />
                </Button>
              </div>

              <div className="bg-(--caution-tint) border border-(--caution-rule) rounded-lg p-3 flex items-start gap-3">
                <div className="w-5 h-5 rounded-full bg-(--caution-tint) flex items-center justify-center shrink-0 mt-0.5">
                  <ClipboardCheck size={12} className="text-(--caution)" />
                </div>
                <div>
                  <div className="text-sm font-medium text-(--caution) mb-1">Compliance Summary</div>
                  <p className="text-xs text-(--caution) leading-relaxed">
                    {stalledKRs.length === 0
                      ? "All Key Results have recent check-ins."
                      : `${stalledKRs.length} Key Result${stalledKRs.length > 1 ? "s" : ""} missing recent check-ins. Send reminders to KR owners to improve compliance.`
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
                  <p className="text-sm font-medium text-muted-foreground">Great compliance</p>
                  <p className="text-xs mt-1">All KRs have recent check-ins</p>
                </div>
              ) : (
                stalledKRs.map((kr) => {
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
                              <span>Last check-in {formatDaysSince(kr.daysSinceCheckin)}</span>
                            </div>
                          </div>
                        </div>
                        <Badge variant="outline" className="text-(--caution) border-(--caution-rule) bg-(--caution-tint) shrink-0">
                          Overdue
                        </Badge>
                      </div>

                      <div className="flex items-center gap-2 mt-4 pt-3 border-t border-border">
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1 h-8 text-xs gap-1.5 bg-muted hover:bg-muted text-foreground"
                          onClick={() => checkinMutation.mutate(kr.id)}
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

            {/* Footer */}
            {stalledKRs.length > 0 && (
              <div className="p-6 border-t border-border bg-muted">
                <div className="flex gap-3">
                  <Button
                    className="flex-1 bg-foreground text-background hover:bg-foreground/90 gap-2"
                    onClick={handleSendAllReminders}
                    disabled={isSendingAll || allSent}
                  >
                    {isSendingAll ? (
                      <><Loader2 size={16} className="animate-spin" /> Sending...</>
                    ) : allSent ? (
                      <><CheckCircle2 size={16} /> All reminders sent</>
                    ) : (
                      <><CheckCircle2 size={16} /> Send reminders to all</>
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 border-border text-foreground hover:bg-muted gap-2"
                    onClick={handleAskPace}
                  >
                    <Sparkles size={16} /> Ask Pace
                  </Button>
                </div>
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
