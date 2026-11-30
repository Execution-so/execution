import { tokens } from "@/lib/design-tokens";

interface QuickChipProps {
  label: string;
  onClick?: () => void;
}

export function QuickChip({ label, onClick }: QuickChipProps) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        padding: "7px 13px",
        borderRadius: 9999,
        background: `${tokens.accent.violet}0F`,
        border: `1px solid ${tokens.accent.violet}4C`,
        color: tokens.accent.violet,
        font: "500 12px/1 var(--sans)",
        cursor: "pointer",
      }}
    >
      <span style={{ width: 5, height: 5, borderRadius: "50%", background: tokens.accent.violetLight }} />
      {label}
    </button>
  );
}
