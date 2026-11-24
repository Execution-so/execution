import type { MetricRead } from "@shared/onboarding-signals";
import type { LegacyStrategyPayload, ModelStrategyPayload } from "../pace/strategy-generation-runner";

// The drift narrative's digit regex (server/lib/pace/drift-finding-narrative/compute.ts,
// paid code, so copied rather than imported), plus a k/m/b suffix.
const NUMBER_RE = /(\d+(?:[.,]\d+)*)([kmb](?![a-z]))?/gi;
const EXPONENT: Record<string, number> = { k: 3, m: 6, b: 9 };

/**
 * Every number written in `text`, with "12k" read as 12000.
 * ponytail: digits only. A spelled-out number fails closed, and a real user
 * number paired to the wrong Key Result still passes (the same ceiling
 * compute.ts documents).
 */
export function userStatedNumbers(text: string): number[] {
  return Array.from(text.matchAll(NUMBER_RE), ([, digits, suffix]) =>
    // Through the exponent, not a multiply: 1.1 * 1000 is 1100.0000000000002.
    Number(`${digits.replace(/,/g, "")}e${suffix ? EXPONENT[suffix.toLowerCase()] : 0}`),
  );
}

const UNITS_FOR_READ: Record<MetricRead["unit"], string[]> = {
  count: ["count", "users"],
  usd: ["$"],
  percent: ["%"],
};

/**
 * Code decides every baseline of a drafted plan, in this order: the read the
 * Key Result names by readKey when its unit fits, else the model's baseline
 * when the user wrote that number (`userText` holds the user's own rows only),
 * else null ("no baseline yet"). Pure: no I/O.
 */
export function lockBaselines(
  data: ModelStrategyPayload,
  { reads, userText }: { reads: MetricRead[]; userText: string },
): LegacyStrategyPayload {
  const stated = new Set(userStatedNumbers(userText));
  return {
    ...data,
    objectives: data.objectives.map((objective) => ({
      ...objective,
      keyResults: objective.keyResults.map(({ readKey, baseline, ...kr }) => {
        const read = reads.find((r) => r.metricKey === readKey);
        if (read && UNITS_FOR_READ[read.unit]?.includes(kr.unit ?? "")) {
          return { ...kr, baseline: String(read.value), read };
        }
        const n = Number(baseline?.replace(/,/g, ""));
        return { ...kr, baseline: baseline && stated.has(n) ? String(n) : null };
      }),
    })),
  };
}
