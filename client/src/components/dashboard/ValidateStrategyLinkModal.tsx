import { X, CheckCircle2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";

interface ValidateStrategyLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ValidateStrategyLinkModal({ isOpen, onClose }: ValidateStrategyLinkModalProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-foreground/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-card border border-border rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-border flex justify-between items-center">
                 <h2 className="text-xl font-display font-medium text-foreground">Strategy Alignment</h2>
                 <Button variant="ghost" size="icon" onClick={onClose} className="text-muted-foreground hover:text-foreground">
                    <X size={20} />
                 </Button>
              </div>

              <div className="p-8 flex flex-col items-center text-center">
                <CheckCircle2 size={48} className="text-(--steady) mb-4" />
                <h3 className="text-lg font-medium text-foreground mb-2">All initiatives are linked</h3>
                <p className="text-sm text-muted-foreground max-w-xs">
                  Every initiative is linked to a Key Result. Use the Strategy page to manage KR-to-KR hierarchy across teams.
                </p>
              </div>

              <div className="p-6 pt-0 flex justify-end">
                <Button variant="outline" onClick={onClose} className="border-border text-foreground hover:bg-muted">
                  Close
                </Button>
              </div>
            </motion.div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
