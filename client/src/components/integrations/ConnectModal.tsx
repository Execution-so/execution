import { useEffect, useRef } from "react";
import { statusTierCopy, type CatalogEntryWire } from "@shared/integration-catalog";
import { tokens } from "@/lib/design-tokens";

interface Props {
  entry: CatalogEntryWire;
  /** Pace writes to no tool in this workspace: the sentence promises reads only. */
  readOnly?: boolean;
  open: boolean;
  isConnecting: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /**
   * Cancel-button handler. Stays live even while connecting so the user can abort
   * a stuck connect (the COOP fix means a closed popup can't be auto-detected).
   * Falls back to onClose when not provided.
   */
  onCancel?: () => void;
}

export function ConnectModal({ entry, readOnly, open, isConnecting, onConfirm, onClose, onCancel }: Props) {
  const handleCancel = onCancel ?? onClose;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // Capture the previously-focused element so we can restore it on close/unmount.
  const priorFocusRef = useRef<HTMLElement | null>(null);

  // Focus management: capture prior focus when modal opens, focus Cancel,
  // restore prior focus when modal closes or unmounts.
  useEffect(() => {
    if (open) {
      priorFocusRef.current = (document.activeElement as HTMLElement | null) ?? null;
      cancelRef.current?.focus();
    } else {
      const prior = priorFocusRef.current;
      if (prior && document.contains(prior)) {
        prior.focus();
      }
    }
  }, [open]);

  // Restore focus on unmount (handles cases where open stays true but component unmounts).
  useEffect(() => {
    return () => {
      const prior = priorFocusRef.current;
      if (prior && document.contains(prior)) {
        prior.focus();
      }
    };
  }, []);

  // Escape-to-close (disabled while connecting).
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !isConnecting) {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, isConnecting, onClose]);

  if (!open) return null;

  // Focus trap: Tab/Shift+Tab wraps between the two buttons.
  // While connecting, Confirm is disabled but Cancel stays live (the abort escape
  // hatch), so it's the only focusable control - pin Tab to it rather than letting
  // focus fall through to the page behind the (still-blocking) backdrop.
  function onTrapKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Tab") return;
    const cancel = cancelRef.current;
    const confirm = confirmRef.current;
    if (!cancel) return;
    if (isConnecting) {
      e.preventDefault();
      cancel.focus();
      return;
    }
    if (!confirm) return;
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === cancel) {
        e.preventDefault();
        confirm.focus();
      }
    } else {
      if (active === confirm) {
        e.preventDefault();
        cancel.focus();
      }
    }
  }

  const modalSentence = statusTierCopy(entry.status, readOnly).modalSentence(entry.displayName);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Connect ${entry.displayName}`}
      onKeyDown={onTrapKeyDown}
      style={{
        position: "fixed",
        inset: 0,
        background: `${tokens.fg[1]}8C`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 50,
      }}
      onClick={isConnecting ? undefined : onClose}
    >
      <div
        style={{
          width: 420,
          maxWidth: "90vw",
          background: tokens.bg.surface,
          borderRadius: 14,
          padding: 24,
          border: `1px solid ${tokens.border.default}`,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 style={{ marginTop: 0, color: tokens.fg[1] }}>{entry.displayName}</h3>

        {entry.capabilityBlurb && (
          <p style={{ color: tokens.fg.muted, margin: "0 0 10px" }}>
            {entry.capabilityBlurb}
          </p>
        )}

        <p style={{ fontSize: 13, color: tokens.fg.muted, margin: "0 0 16px" }}>
          {modalSentence}
        </p>

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button
            ref={cancelRef}
            type="button"
            onClick={handleCancel}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              background: "transparent",
              color: tokens.fg[2],
              border: `1px solid ${tokens.border.default}`,
              cursor: "pointer",
              opacity: 1,
            }}
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            disabled={isConnecting}
            onClick={onConfirm}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              background: tokens.accent.violet,
              color: tokens.bg.canvas,
              border: "none",
              cursor: isConnecting ? "wait" : "pointer",
              opacity: isConnecting ? 0.7 : 1,
              fontWeight: 500,
            }}
          >
            {isConnecting ? "Connecting…" : "Connect via OAuth"}
          </button>
        </div>
      </div>
    </div>
  );
}
