import { X, Sparkles, AlertTriangle } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { usePace } from "@/layouts/AppLayout";

interface BlockedInitiative {
  id: string;
  title: string;
  type: string;
}

interface BlockedInitiativesDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  blockedInitiatives: BlockedInitiative[];
}

export function BlockedInitiativesDrawer({ isOpen, onClose, blockedInitiatives }: BlockedInitiativesDrawerProps) {
  const { openChat } = usePace();

  const handleAskPace = (initiative: BlockedInitiative) => {
    const message = `I have a blocked initiative: "${initiative.title}". What might be causing the blocker and what should I do to unblock it?`;
    onClose();
    openChat(message);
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
                <h2 className="text-xl font-display font-medium text-foreground">Blocked Initiatives</h2>
                <Button variant="ghost" size="icon" onClick={onClose} className="text-muted-foreground hover:text-foreground">
                  <X size={20} />
                </Button>
              </div>

              <div className="bg-(--drift-tint) border border-(--drift-rule) rounded-lg p-3 flex items-start gap-3">
                <div className="w-5 h-5 rounded-full bg-(--drift-tint) flex items-center justify-center shrink-0 mt-0.5">
                  <AlertTriangle size={12} className="text-(--drift)" />
                </div>
                <div>
                  <div className="text-sm font-medium text-(--drift) mb-1">Blocker Summary</div>
                  <p className="text-xs text-(--drift) leading-relaxed">
                    {blockedInitiatives.length === 0
                      ? "No blocked initiatives found."
                      : `${blockedInitiatives.length} initiative${blockedInitiatives.length > 1 ? "s are" : " is"} currently blocked. Review each and take action to unblock progress.`
                    }
                  </p>
                </div>
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {blockedInitiatives.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                  <AlertTriangle size={32} className="mb-3 text-(--steady)" />
                  <p className="text-sm font-medium text-muted-foreground">No blocked initiatives</p>
                  <p className="text-xs mt-1">All initiatives are progressing normally</p>
                </div>
              ) : (
                blockedInitiatives.map((initiative) => (
                  <div key={initiative.id} className="bg-muted border border-border rounded-xl p-4 hover:border-border transition-colors group">
                    <div className="flex justify-between items-start mb-3">
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-(--drift-tint) flex items-center justify-center mt-0.5 shrink-0">
                          <AlertTriangle size={14} className="text-(--drift)" />
                        </div>
                        <div>
                          <h3 className="text-sm font-medium text-foreground leading-snug mb-1">{initiative.title}</h3>
                        </div>
                      </div>
                      <Badge variant="outline" className="text-(--drift) border-(--drift-rule) bg-(--drift-tint) shrink-0">
                        Blocked
                      </Badge>
                    </div>

                    <div className="flex items-center gap-2 mt-4 pt-3 border-t border-border">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 h-8 text-xs gap-1.5 border-border bg-accent hover:bg-accent/80 text-primary border-(--ed-accent-rule)"
                        onClick={() => handleAskPace(initiative)}
                      >
                        <Sparkles size={12} /> Ask Pace
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
