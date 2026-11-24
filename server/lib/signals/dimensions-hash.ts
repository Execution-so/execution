import { createHash } from "node:crypto";

/** Stable sha256 of a dimensions object: keys sorted, so {a:1,b:2} === {b:2,a:1}. Empty → constant. */
export function dimensionsHash(dimensions: Record<string, unknown> | null | undefined): string {
  const obj = dimensions ?? {};
  const canonical = JSON.stringify(obj, Object.keys(obj).sort());
  return createHash("sha256").update(canonical).digest("hex");
}
