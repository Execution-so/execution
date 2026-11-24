/** Two-letter tile for a plan (G15.9): a quarter or half code wins, else the initials of the first two words, else the first two letters. */
export function planGlyph(name: string): string {
  const code = name.match(/\b([QH][1-4])\b/i);
  if (code) return code[1].toUpperCase();
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1 && words[0].length >= 2) return words[0].slice(0, 2).toUpperCase();
  return "··";
}
