import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { MessageSquarePlus, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/queryClient";

/**
 * Feedback dialog. `asMenuItem` renders the trigger as a `DropdownMenuItem`
 * (for the user menu) instead of the standalone button (legacy topbar spot).
 * Uses a Dialog rather than a Popover: a Popover positions itself relative
 * to its trigger, which breaks once the trigger lives inside a menu that
 * closes on selection - a Dialog is trigger-position-independent, so
 * `onSelect`'s `preventDefault()` (keeping the menu mounted) is all that's
 * needed to keep this component, and the dialog it owns, alive.
 */
export function FeedbackPopover({ asMenuItem = false }: { asMenuItem?: boolean } = {}) {
  const { currentWorkspace } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedback.trim() || !currentWorkspace) return;

    setIsSubmitting(true);

    try {
      const response = await apiRequest(
        "POST",
        `/api/workspaces/${currentWorkspace.id}/feedback`,
        { feedbackText: feedback.trim() }
      );

      if (!response.ok) {
        throw new Error("Failed to submit feedback");
      }

      setIsSuccess(true);
      toast.success("Feedback sent!");

      setTimeout(() => {
        setIsOpen(false);
        setIsSuccess(false);
        setFeedback("");
      }, 1500);
    } catch (err: any) {
      toast.error(err.message || "Failed to send feedback");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      {asMenuItem ? (
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault();
            setIsOpen(true);
          }}
        >
          <MessageSquarePlus className="mr-2 h-4 w-4 text-muted-foreground" />
          <span>Send feedback</span>
        </DropdownMenuItem>
      ) : (
        <Button
          variant="outline"
          size="sm"
          aria-label="BETA Feedback"
          onClick={() => setIsOpen(true)}
          className="bg-muted border-border hover:bg-accent hover:border-border text-muted-foreground hover:text-foreground gap-2 h-9"
        >
          <MessageSquarePlus size={16} />
          <span className="hidden sm:inline">BETA Feedback</span>
        </Button>
      )}

      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent className="sm:max-w-[420px] bg-card border-border text-foreground">
          {isSuccess ? (
            <div className="h-[200px] flex flex-col items-center justify-center p-6 text-center animate-in fade-in zoom-in-95 duration-200">
              <div className="w-12 h-12 rounded-full bg-(--steady-tint) flex items-center justify-center text-(--steady) mb-3">
                <Send size={24} />
              </div>
              <h3 className="font-medium text-foreground mb-1">Thank you!</h3>
              <p className="text-sm text-muted-foreground">Your feedback helps us improve Velocity.</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Send feedback</DialogTitle>
              </DialogHeader>

              <div className="space-y-2">
                <Label htmlFor="feedback" className="sr-only">Your feedback</Label>
                <Textarea
                  id="feedback"
                  placeholder="What's on your mind? Found a bug or have a feature request?"
                  className="min-h-[100px] resize-none bg-muted border-border focus:border-primary/50 text-sm"
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                />
              </div>

              <DialogFooter>
                <Button
                  type="submit"
                  size="sm"
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                  disabled={!feedback.trim() || isSubmitting}
                >
                  {isSubmitting ? "Sending..." : "Send Feedback"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
