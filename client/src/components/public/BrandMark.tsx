import { BRAND } from "@shared/brand";

interface BrandMarkProps {
  size?: number;
  withWordmark?: boolean;
  className?: string;
}

/**
 * The mark from the design: a black rounded square with a white play
 * triangle, plus the serif wordmark. The only source for the logo; PNGs
 * are generated from it by server/scripts/design/brand-assets.mjs.
 *
 * The `.mark` kit class (editorial.css) is sized for wrapping a tiny glyph
 * span at a fixed 24px, which would fight the `size` prop and duplicate the
 * background this SVG already draws with its own `rect`. So the square and
 * triangle are drawn entirely in the SVG's own 24x24 viewBox, which scales
 * to `size` via the width/height attributes; no kit class on the svg itself.
 */
export function BrandMark({ size = 24, withWordmark = false, className }: BrandMarkProps) {
  const base = BRAND.name.replace(/\.so$/, "");
  const suffix = BRAND.name.endsWith(".so") ? ".so" : "";
  return (
    <span className={["inline-flex items-center gap-2", className].filter(Boolean).join(" ")}>
      <svg
        role="img"
        aria-label={BRAND.name}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        style={{ width: size, height: size }}
      >
        <title>{BRAND.name}</title>
        <rect width="24" height="24" rx="6" fill="currentColor" className="text-(--ink-1)" />
        <path d="M9.5 7.5v9l7-4.5z" fill="var(--ink-on)" />
      </svg>
      {withWordmark && (
        <span className="wordmark">
          {base}
          {suffix && <i>{suffix}</i>}
        </span>
      )}
    </span>
  );
}
