/**
 * Minimal JSON Schema check for Pace tool inputs, run at dispatch in runToolLoop.
 * Enforces only what our tool schemas use: type, required, enum, properties, items.
 * Anything else (anyOf, format, min/max, pattern, defaults) is ignored, so a
 * Composio-derived schema can never block a call the model got right.
 * ponytail: no ajv; add it if a tool ever needs min/max/pattern enforced here.
 */
type Schema = Record<string, unknown>;

const jsonType = (v: unknown): string =>
  v === null ? "null" : Array.isArray(v) ? "array" : typeof v;

const matchesType = (t: string, v: unknown): boolean =>
  t === "integer" ? Number.isInteger(v) : t === "number" ? typeof v === "number" : jsonType(v) === t;

/** Returns one plain sentence per violation, empty when the input fits. */
export function findSchemaViolations(schema: unknown, input: unknown, path = "input"): string[] {
  if (!schema || typeof schema !== "object") return [];
  const s = schema as Schema;
  const out: string[] = [];

  const types = typeof s.type === "string" ? [s.type] : Array.isArray(s.type) ? (s.type as string[]) : [];
  if (s.nullable === true && input === null) return out;
  if (types.length > 0 && !types.some((t) => matchesType(t, input))) {
    out.push(`${path}: expected ${types.join(", ")}, got ${jsonType(input)}`);
    return out;
  }

  if (Array.isArray(s.enum) && !s.enum.includes(input)) {
    out.push(`${path}: must be one of ${s.enum.join(", ")}`);
    return out;
  }

  if (input && typeof input === "object" && !Array.isArray(input)) {
    const obj = input as Record<string, unknown>;
    const props = (s.properties ?? {}) as Record<string, unknown>;
    const child = (k: string) => (path === "input" ? k : `${path}.${k}`);
    for (const k of (s.required as string[] | undefined) ?? []) {
      if (obj[k] === undefined) out.push(`${child(k)} is required`);
    }
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && props[k]) out.push(...findSchemaViolations(props[k], v, child(k)));
    }
  } else if (Array.isArray(input) && s.items) {
    input.forEach((v, i) => out.push(...findSchemaViolations(s.items, v, `${path}[${i}]`)));
  }
  return out;
}
