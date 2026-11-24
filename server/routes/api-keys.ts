import { Router, Request, Response } from "express";
import { randomBytes, createHash } from "crypto";
import { z } from "zod";
import { requireAuth, requireWorkspace, requireAdmin } from "../middleware/auth";
import { requireFeature } from "../lib/billing/tier-guard";
import {
  createWorkspaceApiKey,
  getWorkspaceApiKeys,
  revokeApiKey,
  createAuditLog,
} from "../storage";

const router = Router({ mergeParams: true });

// All routes require auth + workspace + admin + controlPlaneApi feature
router.use(requireAuth, requireWorkspace, requireAdmin, requireFeature("controlPlaneApi"));

// ============================================================================
// POST / — Generate a new API key
// ============================================================================
const createKeySchema = z.object({
  name: z.string().min(1).max(100),
  expiresAt: z.string().datetime().optional(),
});

router.post("/", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const userId = req.user!.id;
    const body = createKeySchema.parse(req.body);

    // Generate raw key: gv_ + 32 random bytes as hex (64 chars)
    const rawBytes = randomBytes(32);
    const rawKey = `gv_${rawBytes.toString("hex")}`;
    // key_prefix is varchar(12); 10 + "..." overflowed it, so creating a key always 500ed.
    const keyPrefix = rawKey.substring(0, 9) + "...";
    const keyHash = createHash("sha256").update(rawKey).digest("hex");

    const apiKey = await createWorkspaceApiKey({
      workspaceId,
      name: body.name,
      keyPrefix,
      keyHash,
      createdByUserId: userId,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : undefined,
    });

    createAuditLog({
      workspaceId,
      userId,
      action: "api_key.created",
      entityType: "api_key",
      entityId: apiKey.id,
      metadata: { name: body.name },
    }).catch(() => {});

    // Return the raw key ONCE — it's never stored or retrievable again
    res.status(201).json({
      success: true,
      data: {
        id: apiKey.id,
        name: apiKey.name,
        keyPrefix: apiKey.keyPrefix,
        rawKey, // Only returned on creation
        expiresAt: apiKey.expiresAt,
        createdAt: apiKey.createdAt,
      },
    });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: "Validation error", details: error.errors });
    }
    console.error("Error creating API key:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================================================
// GET / — List workspace API keys (no hashes returned)
// ============================================================================
router.get("/", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const keys = await getWorkspaceApiKeys(workspaceId);
    res.json({ success: true, data: keys });
  } catch (error: any) {
    console.error("Error listing API keys:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================================================
// DELETE /:keyId — Revoke an API key
// ============================================================================
router.delete("/:keyId", async (req: Request, res: Response) => {
  try {
    const workspaceId = req.workspaceId!;
    const userId = req.user!.id;
    const keyId = req.params.keyId as string;

    // First verify the key belongs to this workspace BEFORE revoking
    const keys = await getWorkspaceApiKeys(workspaceId);
    const keyBelongsToWorkspace = keys.some((k) => k.id === keyId);
    if (!keyBelongsToWorkspace) {
      return res.status(404).json({ success: false, error: "API key not found" });
    }

    const result = await revokeApiKey(keyId, userId);
    if (!result) {
      return res.status(404).json({ success: false, error: "API key not found" });
    }

    createAuditLog({
      workspaceId,
      userId,
      action: "api_key.revoked",
      entityType: "api_key",
      entityId: keyId,
    }).catch(() => {});

    res.json({ success: true, data: { id: keyId, revokedAt: result.revokedAt } });
  } catch (error: any) {
    console.error("Error revoking API key:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
