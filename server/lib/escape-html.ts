/**
 * Escape a string for interpolation into hand-written HTML (raw-string
 * emails). React Email templates escape on their own; this is for the few
 * places that build HTML with template literals (H8 stored XSS: an initiative
 * title/description landed unescaped in the owner's email).
 */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c,
  );
}
