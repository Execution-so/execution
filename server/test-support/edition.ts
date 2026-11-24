import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * True in the private repo, false in the public copy, which has no paid
 * directories (edition/paid-paths.txt). Tests only: gate a test that asserts
 * Cloud-only behavior with `it.runIf(isCloud)` so the public copy's suite
 * passes on its own. App code reaches paid code through the edition seams,
 * never through this flag.
 */
export const isCloud = existsSync(fileURLToPath(new URL("../lib/predictions", import.meta.url)));
