/**
 * Pure-logic validator for PATCH /api/users/me/preferences body.
 *
 * Returns either { ok: true, updates } where `updates` is the sanitized
 * partial-update object suitable for `db.update(users).set(updates)`, or
 * { ok: false, error } with a human-readable message for the 400 response.
 *
 * Date fields arrive as ISO strings on the wire; this validator parses them
 * into Date objects so the route layer doesn't need to know the shape.
 */

const DENSITY_VALUES = ["compact", "comfortable", "spacious"] as const;

export const SURFACE_SLUGS = [
  "plans",
  "initiatives",
  "roadmap",
  "drift",
] as const;

export type SurfaceSlug = (typeof SURFACE_SLUGS)[number];

export type CoachmarksSeenPatch = Partial<Record<SurfaceSlug, string | null>>;

const ALLOWED_FIELDS = [
  "tourCompletedAt",
  "density",
  "defaultView",
  "timezone",
  "lastVisitDismissedAt",
  "notificationsNudgeDismissedAt",
  "coachmarksSeen",
] as const;

type AllowedField = (typeof ALLOWED_FIELDS)[number];

export type PreferencesUpdate = {
  tourCompletedAt?: Date | null;
  density?: (typeof DENSITY_VALUES)[number] | null;
  defaultView?: string | null;
  timezone?: string | null;
  lastVisitDismissedAt?: Date | null;
  notificationsNudgeDismissedAt?: Date | null;
  coachmarksSeen?: CoachmarksSeenPatch;
};

export type ValidatePreferencesResult =
  | { ok: true; updates: PreferencesUpdate }
  | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseIsoDate(value: unknown, field: string): Date | { error: string } {
  if (typeof value !== "string") {
    return { error: `${field} must be an ISO date string or null` };
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return { error: `${field} is not a valid ISO date` };
  }
  return d;
}

export function validatePreferencesUpdate(body: unknown): ValidatePreferencesResult {
  if (!isPlainObject(body)) {
    return { ok: false, error: "Body must be a JSON object" };
  }

  const keys = Object.keys(body);
  if (keys.length === 0) {
    return { ok: false, error: "No updates provided (empty body)" };
  }

  const unknown = keys.find(
    (k) => !(ALLOWED_FIELDS as readonly string[]).includes(k),
  );
  if (unknown) {
    return { ok: false, error: `Unknown field: ${unknown}` };
  }

  const updates: PreferencesUpdate = {};

  for (const key of keys as AllowedField[]) {
    const raw = body[key];

    if (raw === null) {
      if (key === "coachmarksSeen") {
        return { ok: false, error: "coachmarksSeen cannot be null; send {} to clear" };
      }
      updates[key] = null;
      continue;
    }

    switch (key) {
      case "density": {
        if (
          typeof raw !== "string" ||
          !(DENSITY_VALUES as readonly string[]).includes(raw)
        ) {
          return {
            ok: false,
            error: `density must be one of ${DENSITY_VALUES.join(", ")} or null`,
          };
        }
        updates.density = raw as PreferencesUpdate["density"];
        break;
      }
      case "defaultView": {
        if (typeof raw !== "string") {
          return { ok: false, error: "defaultView must be a string or null" };
        }
        if (raw.length > 40) {
          return { ok: false, error: "defaultView must be 40 chars or fewer" };
        }
        updates.defaultView = raw;
        break;
      }
      case "timezone": {
        if (typeof raw !== "string") {
          return { ok: false, error: "timezone must be a string or null" };
        }
        if (raw.length > 60) {
          return { ok: false, error: "timezone must be 60 chars or fewer" };
        }
        updates.timezone = raw;
        break;
      }
      case "tourCompletedAt":
      case "lastVisitDismissedAt":
      case "notificationsNudgeDismissedAt": {
        const parsed = parseIsoDate(raw, key);
        if (parsed instanceof Date) {
          updates[key] = parsed;
        } else {
          return { ok: false, error: parsed.error };
        }
        break;
      }
      case "coachmarksSeen": {
        if (!isPlainObject(raw)) {
          return { ok: false, error: "coachmarksSeen must be an object" };
        }
        const patch: CoachmarksSeenPatch = {};
        for (const [slug, value] of Object.entries(raw)) {
          if (!(SURFACE_SLUGS as readonly string[]).includes(slug)) {
            return { ok: false, error: `coachmarksSeen contains unknown surface: ${slug}` };
          }
          if (value === null) {
            patch[slug as SurfaceSlug] = null;
          } else if (typeof value === "string") {
            const d = new Date(value);
            if (Number.isNaN(d.getTime())) {
              return { ok: false, error: `coachmarksSeen.${slug} is not a valid ISO date` };
            }
            patch[slug as SurfaceSlug] = value;
          } else {
            return { ok: false, error: `coachmarksSeen.${slug} must be an ISO string or null` };
          }
        }
        updates.coachmarksSeen = patch;
        break;
      }
    }
  }

  return { ok: true, updates };
}
