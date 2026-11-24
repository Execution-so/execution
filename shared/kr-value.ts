import { z } from "zod";

/**
 * A KR baseline, target, current value or check-in value on the wire.
 * key_results and kr_checkins store numeric(18,2); this bound keeps every
 * accepted number inside the column and inside JS integer precision, and
 * `.finite()` rejects the Infinity that JSON.parse makes of 1e400 (review L34).
 */
export const KR_VALUE_MAX = 1e15;

export const krValueSchema = z
  .number()
  .finite()
  .min(-KR_VALUE_MAX, `Value must be at least -${KR_VALUE_MAX.toLocaleString("en-US")}`)
  .max(KR_VALUE_MAX, `Value must be at most ${KR_VALUE_MAX.toLocaleString("en-US")}`);
