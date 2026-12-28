import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";

export const server = setupServer(
  http.get("/api/workspaces/:id/roadmaps/me/views", () => HttpResponse.json({success:true,data:[]})),
  http.get("/api/workspaces/:id/roadmaps/workspace/planning", () => HttpResponse.json({success:true,data:{items:[],revision:0}})),
  // Default handler: mint a stream token for the Phase 3 streaming onboarding.
  http.post("/api/pulse/generate-okrs/stream/token", async () => {
    return HttpResponse.json({ success: true, data: { streamToken: "test-token", expiresIn: 60 } });
  }),
);
