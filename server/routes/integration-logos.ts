/**
 * A catalog app's logo, served from this server. Mounted at
 * /api/integration-logos with no sign in: an <img> cannot send the token. So
 * the address carries a catalog key and nothing else, and
 * lib/integrations/catalog/logo.ts decides what is fetched for it.
 */
import { Router, Request, Response } from "express";
import { fetchCatalogLogo } from "../lib/integrations/catalog/logo";

const router = Router();

router.get("/:catalogKey", async (req: Request, res: Response) => {
  try {
    const logo = await fetchCatalogLogo(String(req.params.catalogKey));
    if (!logo) return res.status(404).json({ success: false, error: "No logo" });
    res.set({
      "Content-Type": logo.contentType,
      "Cache-Control": "public, max-age=604800",
      // The bytes come from another host. An SVG opened as a page of this
      // origin runs no script and reads none of this origin's storage.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(logo.body);
  } catch (err) {
    console.error("[integration-logos] failed:", err);
    res.status(500).json({ success: false, error: "The logo could not be read" });
  }
});

export default router;
