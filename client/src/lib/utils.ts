import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Formats a KR numeric value (stored as decimal(10,2) string like "15000.00") for display.
// Strips trailing zeros: "15000.00" → "15000", "9.50" → "9.5", "9.75" → "9.75".
export function formatKRValue(value: string | number | null | undefined): string {
  if (value == null || value === "") return "0"
  const n = Number(value)
  if (Number.isNaN(n)) return String(value)
  return n.toString()
}

// For display: a value nobody measured shows emptyLabel, never "0". formatKRValue
// stays for edit prefills, which want a plain string.
export function krValueLabel(value: string | number | null | undefined, emptyLabel: string): string {
  return value == null || value === "" ? emptyLabel : formatKRValue(value)
}
