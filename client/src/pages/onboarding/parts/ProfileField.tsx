import { useEffect, useRef, useState } from "react";
import { tokens } from "@/lib/design-tokens";

interface ProfileFieldProps {
  label: string;
  value: string;
  idx: number;
}

export function ProfileField({ label, value, idx }: ProfileFieldProps) {
  const filled = !!value;
  const [justFilled, setJustFilled] = useState(false);
  const prevValue = useRef(value);

  // Fire the flash ONLY on the empty -> filled edge. On mount-with-value
  // prevValue already equals value, so nothing fires (reload guard). Cleared
  // on the tint animation's end (the longer of the two) - guarded on
  // animationName because the checkmark pop's animationend bubbles up too.
  useEffect(() => {
    const was = prevValue.current;
    if (!was && value) setJustFilled(true);
    prevValue.current = value;
  }, [value]);

  return (
    <div
      className={justFilled ? "pf-flash-row" : undefined}
      onAnimationEnd={(e) => {
        if (e.animationName === "pf-tint-flash") setJustFilled(false);
      }}
      style={{
        padding: "14px 16px",
        borderTop: idx === 0 ? `1px solid ${tokens.border.subtle}` : "none",
        borderBottom: `1px solid ${tokens.border.subtle}`,
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        background: filled ? `${tokens.accent.violet}0A` : "transparent",
        transition: "background 240ms",
      }}
    >
      <div
        style={{
          width: 18,
          height: 18,
          borderRadius: 6,
          marginTop: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: filled ? `${tokens.accent.violet}2E` : "transparent",
          border: filled ? `1px solid ${tokens.accent.violet}66` : `1px dashed ${tokens.border.strong}`,
        }}
      >
        {filled && (
          <svg
            className={justFilled ? "pf-flash-check" : undefined}
            aria-hidden="true"
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke={tokens.accent.violetLight}
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ font: '600 10px/1 var(--mono)', letterSpacing: "0.12em", textTransform: "uppercase", color: filled ? tokens.accent.violetLight : tokens.fg.muted }}>
          {label}
        </div>
        <div style={{ marginTop: 6, font: "500 13px/1.4 var(--sans)", color: filled ? tokens.fg[1] : tokens.fg.muted, fontStyle: filled ? "normal" : "italic" }}>
          {filled ? value : "listening…"}
        </div>
      </div>
    </div>
  );
}
