// server/lib/integrations/catalog/logo.ts
import { eq } from "drizzle-orm";
import { db } from "../../../db";
import { integrationCatalog } from "@shared/schema";

/**
 * The wire's `logoUrl` for a catalog row: this server's own route
 * (routes/integration-logos.ts), so a browser never asks the host the row names.
 */
export function catalogLogoPath(catalogKey: string, logoUrl: string | null | undefined): string | null {
  return logoUrl ? `/api/integration-logos/${encodeURIComponent(catalogKey)}` : null;
}

// The hosts a stored logo URL may name. One today.
const LOGO_HOSTS = new Set(["logos.composio.dev"]);
export const MAX_LOGO_BYTES = 1024 * 1024;
const LOGO_TIMEOUT_MS = 5000;

/**
 * A catalog row's logo, fetched from the address the row holds. The route that
 * calls this takes no sign in, so it must not fetch for whoever asks: the caller
 * names a catalog key, never an address, and the stored address is fetched only
 * over https, only from LOGO_HOSTS, only if it answers with an image no larger
 * than MAX_LOGO_BYTES within LOGO_TIMEOUT_MS. Null for anything else.
 */
export async function fetchCatalogLogo(catalogKey: string): Promise<{ contentType: string; body: Buffer } | null> {
  const [row] = await db
    .select({ logoUrl: integrationCatalog.logoUrl })
    .from(integrationCatalog)
    .where(eq(integrationCatalog.catalogKey, catalogKey))
    .limit(1);
  if (!row?.logoUrl) return null;
  try {
    const url = new URL(row.logoUrl);
    if (url.protocol !== "https:" || !LOGO_HOSTS.has(url.hostname)) return null;
    // redirect "error": a redirect could lead off the allowed host.
    // ponytail: nothing is kept here, so every browser's first ask for a logo is
    // one fetch upstream (the route's Cache-Control stops its later ones). Keep
    // the bytes in a Map by URL if the upstream host starts refusing this server.
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(LOGO_TIMEOUT_MS) });
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok || !res.body || !contentType.toLowerCase().startsWith("image/")) return null;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_LOGO_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return { contentType, body: Buffer.concat(chunks) };
  } catch (err) {
    console.warn(`[integration-logos] ${catalogKey}: ${(err as Error)?.message}`);
    return null;
  }
}
