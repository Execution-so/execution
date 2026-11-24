import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tokens } from "@/lib/design-tokens";

export type Placement = "below" | "above" | "right" | "above-left";

export type AnchoredCoachmarkCardProps = {
  /** value of the anchor attribute on the page (e.g., "plans-header") */
  anchor: string;
  /**
   * Attribute name to query - `data-tour-anchor` for FirstTimeTour, OR
   * `data-coachmark-anchor` for SurfaceCoachmarks. Independent attribute
   * names so the two systems don't collide.
   */
  anchorAttr: "data-tour-anchor" | "data-coachmark-anchor";
  placement: Placement;
  pulse?: boolean;
  /** Step counter "X/Y". Omitted = no counter rendered. */
  step?: { idx: number; total: number };
  /** Counter prefix (e.g., "Pace Tour"). Defaults to "" if step is set. */
  stepCounterPrefix?: string;
  title: string;
  body: string;
  primaryLabel: string;
  secondaryLabel?: string;
  onPrimary: () => void;
  /** Called on Skip click, ESC, AND backdrop click. */
  onSecondary?: () => void;
  learnMoreHref?: string;
  /** Test-id prefix; e.g. 'first-time-tour' yields 'first-time-tour-card'. */
  testIdPrefix: string;
};

const CARD_WIDTH = 320;
const CARD_GAP = 12;
const VIEWPORT_PADDING = 16;
const PULSE_DURATION_MS = 600;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function findAnchorRect(anchor: string, attr: string): DOMRect | null {
  if (typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>(`[${attr}="${anchor}"]`);
  return el?.getBoundingClientRect() ?? null;
}

export function computeCardPosition(
  anchor: DOMRect,
  placement: Placement,
  viewport: { width: number; height: number },
  cardSize: { width: number; height: number },
): { top: number; left: number } {
  let top: number;
  let left: number;
  switch (placement) {
    case "below":
      top = anchor.bottom + CARD_GAP;
      left = anchor.left;
      break;
    case "above":
      top = anchor.top - cardSize.height - CARD_GAP;
      left = anchor.left;
      break;
    case "right":
      top = anchor.top;
      left = anchor.right + CARD_GAP;
      break;
    case "above-left":
      top = anchor.top - cardSize.height - CARD_GAP;
      left = anchor.right - cardSize.width;
      break;
  }
  const maxLeft = viewport.width - cardSize.width - VIEWPORT_PADDING;
  const maxTop = viewport.height - cardSize.height - VIEWPORT_PADDING;
  if (left < VIEWPORT_PADDING) left = VIEWPORT_PADDING;
  if (left > maxLeft) left = Math.max(VIEWPORT_PADDING, maxLeft);
  if (top < VIEWPORT_PADDING) top = VIEWPORT_PADDING;
  if (top > maxTop) top = Math.max(VIEWPORT_PADDING, maxTop);
  return { top, left };
}

export function AnchoredCoachmarkCard(props: AnchoredCoachmarkCardProps) {
  const {
    anchor, anchorAttr, placement, pulse = false, step, stepCounterPrefix = "",
    title, body, primaryLabel, secondaryLabel, onPrimary, onSecondary,
    learnMoreHref, testIdPrefix,
  } = props;

  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const secondaryRef = useRef<HTMLButtonElement | null>(null);
  const learnMoreRef = useRef<HTMLAnchorElement | null>(null);
  // Capture the previously-focused element on mount so dismiss can restore.
  const priorFocusRef = useRef<HTMLElement | null>(null);
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({
    width: CARD_WIDTH, height: 180,
  });
  const reduceMotion = prefersReducedMotion();

  useLayoutEffect(() => {
    const update = () => setAnchorRect(findAnchorRect(anchor, anchorAttr));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const t1 = window.setTimeout(update, 60);
    const t2 = window.setTimeout(update, 250);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [anchor, anchorAttr]);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width !== cardSize.width || rect.height !== cardSize.height) {
      setCardSize({ width: rect.width, height: rect.height });
    }
  }, [cardSize.width, cardSize.height, title, body]);

  // Focus management on mount: capture prior focus, move focus to primary
  // button. On unmount, restore focus to the prior element.
  useEffect(() => {
    priorFocusRef.current = (document.activeElement as HTMLElement | null) ?? null;
    // Defer to after render so refs are populated.
    const id = window.requestAnimationFrame(() => {
      primaryRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(id);
      const prior = priorFocusRef.current;
      if (prior && document.contains(prior)) {
        prior.focus();
      }
    };
  }, []);

  const dismiss = useCallback(() => {
    if (onSecondary) onSecondary();
  }, [onSecondary]);

  // Focus trap: Tab cycles between primary, secondary, and learn-more.
  // Order: secondary → learnMore → primary. Shift+Tab goes the other way.
  // (Visual reading order on the card is roughly the same.)
  const focusOrder = useCallback((): HTMLElement[] => {
    const items: HTMLElement[] = [];
    if (secondaryRef.current) items.push(secondaryRef.current);
    if (learnMoreRef.current) items.push(learnMoreRef.current);
    if (primaryRef.current) items.push(primaryRef.current);
    return items;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dismiss();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusOrder();
      if (items.length === 0) return;
      const current = document.activeElement as HTMLElement | null;
      const idx = current ? items.indexOf(current) : -1;
      if (idx === -1) {
        // Focus drifted outside the card (page underneath). Bring it back.
        e.preventDefault();
        items[0]?.focus();
        return;
      }
      const last = items.length - 1;
      // Always handle Tab/Shift+Tab within the card to keep focus trapped.
      e.preventDefault();
      if (e.shiftKey) {
        // Move to previous item, wrapping from first to last.
        const prev = idx === 0 ? last : idx - 1;
        items[prev]?.focus();
      } else {
        // Move to next item, wrapping from last to first.
        const next = idx === last ? 0 : idx + 1;
        items[next]?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dismiss, focusOrder]);

  const viewport = {
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  };
  const pos = anchorRect
    ? computeCardPosition(anchorRect, placement, viewport, cardSize)
    : { top: viewport.height / 2 - cardSize.height / 2, left: viewport.width / 2 - cardSize.width / 2 };

  const node = (
    <div
      data-testid={`${testIdPrefix}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${testIdPrefix}-title`}
      style={{ position: "fixed", inset: 0, zIndex: 80 }}
    >
      <div
        data-testid={`${testIdPrefix}-backdrop`}
        onClick={dismiss}
        style={{ position: "absolute", inset: 0, background: `${tokens.fg[1]}8C`, cursor: "pointer" }}
      />
      {anchorRect && (
        <div
          data-testid={`${testIdPrefix}-highlight`}
          aria-hidden
          style={{
            position: "absolute",
            top: anchorRect.top - 4,
            left: anchorRect.left - 4,
            width: anchorRect.width + 8,
            height: anchorRect.height + 8,
            borderRadius: 10,
            boxShadow: `0 0 0 2px ${tokens.accent.violetLight}, 0 0 24px ${tokens.accent.violet}73`,
            pointerEvents: "none",
            animationName: !reduceMotion && pulse ? "anchored-coachmark-pulse" : undefined,
            animationDuration: `${PULSE_DURATION_MS}ms`,
            animationTimingFunction: "ease-out",
            animationFillMode: "forwards",
          }}
        />
      )}
      <div
        ref={cardRef}
        data-testid={`${testIdPrefix}-card`}
        style={{
          position: "absolute",
          top: pos.top,
          left: pos.left,
          width: CARD_WIDTH,
          background: tokens.bg.elevated,
          border: `1px solid ${tokens.border.default}`,
          borderRadius: 12,
          overflow: "hidden",
          boxShadow: tokens.gradient.primaryShadow,
          fontFamily: "Inter, system-ui, sans-serif",
        }}
      >
        <div aria-hidden style={{ height: 2, background: tokens.gradient.primary }} />
        <div style={{ padding: "16px 18px 18px" }}>
          {step && (
            <div
              data-testid={`${testIdPrefix}-step-counter`}
              style={{
                font: '600 10.5px/1 "JetBrains Mono", ui-monospace, monospace',
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                backgroundImage: tokens.gradient.primary,
                backgroundClip: "text",
                WebkitBackgroundClip: "text",
                color: "transparent",
                marginBottom: 10,
              }}
            >
              {stepCounterPrefix ? `${stepCounterPrefix} · ` : ""}Step {step.idx + 1}/{step.total}
            </div>
          )}
          <h2
            id={`${testIdPrefix}-title`}
            style={{ font: '600 16px/1.3 Inter, system-ui, sans-serif', color: tokens.fg[1], margin: "0 0 6px" }}
          >
            {title}
          </h2>
          <p
            style={{ font: '400 13px/1.5 Inter, system-ui, sans-serif', color: tokens.fg[3], margin: "0 0 16px" }}
          >
            {body}
          </p>
          {learnMoreHref && (
            <a
              ref={learnMoreRef}
              data-testid={`${testIdPrefix}-learn-more`}
              href={learnMoreHref}
              style={{
                display: "inline-block",
                marginBottom: 12,
                font: '500 12px/1 Inter, system-ui, sans-serif',
                color: tokens.fg[4],
                textDecoration: "underline",
              }}
            >
              Learn more
            </a>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            {secondaryLabel ? (
              <button
                ref={secondaryRef}
                type="button"
                data-testid={`${testIdPrefix}-secondary`}
                onClick={dismiss}
                style={{
                  background: "transparent", border: "none", color: tokens.fg[4],
                  font: '500 13px/1 Inter, system-ui, sans-serif', cursor: "pointer", padding: "6px 0",
                }}
              >
                {secondaryLabel}
              </button>
            ) : <span />}
            <button
              ref={primaryRef}
              type="button"
              data-testid={`${testIdPrefix}-primary`}
              onClick={onPrimary}
              style={{
                background: tokens.gradient.primary,
                boxShadow: tokens.gradient.primaryShadow,
                color: tokens.bg.canvas, border: "none", borderRadius: 8,
                padding: "8px 14px", font: '600 13px/1 Inter, system-ui, sans-serif', cursor: "pointer",
              }}
            >
              {primaryLabel}
            </button>
          </div>
        </div>
      </div>
      <style>{`
        @keyframes anchored-coachmark-pulse {
          0% { box-shadow: 0 0 0 2px ${tokens.accent.violetLight}, 0 0 0 0 ${tokens.accent.violet}8C; }
          70% { box-shadow: 0 0 0 2px ${tokens.accent.violetLight}, 0 0 0 14px ${tokens.accent.violet}00; }
          100% { box-shadow: 0 0 0 2px ${tokens.accent.violetLight}, 0 0 24px ${tokens.accent.violet}73; }
        }
      `}</style>
    </div>
  );

  if (typeof document === "undefined") return node;
  return createPortal(node, document.body);
}
