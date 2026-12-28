import { createHash, randomBytes } from "crypto";

/** A fresh `gv_` key: the raw key is shown once, only its hash is stored. */
export function newApiKey() {
  const rawKey = `gv_${randomBytes(32).toString("hex")}`;
  return {
    rawKey,
    // key_prefix is varchar(12); 10 + "..." overflowed it, so creating a key always 500ed.
    keyPrefix: rawKey.substring(0, 9) + "...",
    keyHash: createHash("sha256").update(rawKey).digest("hex"),
  };
}
