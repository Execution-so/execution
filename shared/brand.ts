/**
 * The one place the product name, legal name, site URL and brand mailboxes
 * live. The flip (rebrand phase 2, spec section 9) set the Execution.so
 * values here; the Railway env (APP_URL, EMAIL_FROM, CONTACT_EMAIL) flips in
 * the same deploy. legalName stays until a corporate rename (E6).
 *
 * Server code reads APP_URL / EMAIL_FROM / CONTACT_EMAIL from env at runtime
 * and falls back to these values. Client code imports them directly.
 */
export const BRAND = {
  name: "Execution.so",
  legalName: "GetVelocity, Inc.",
  url: "https://execution.so",
  supportEmail: "support@execution.so",
  privacyEmail: "privacy@execution.so",
  contactEmail: "sohaib@execution.so",
} as const;

/** "execution.so" - for display text such as footers and mailto links. */
export const BRAND_DOMAIN: string = new URL(BRAND.url).host;

/** "execution-so" - for file names such as CSV exports. */
export const BRAND_SLUG: string = BRAND.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/**
 * Hosts the app 301s to BRAND.url (server/lib/host-redirect.ts). The old
 * domain stays attached to Railway so inbound links keep working; rollback is
 * the Railway env values and DNS, not this list.
 */
