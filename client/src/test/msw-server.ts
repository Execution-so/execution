import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";

export const server = setupServer(
  // Default handler: mint a stream token for the Phase 3 streaming onboarding.
  http.post("/api/pulse/generate-okrs/stream/token", async () => {
    return HttpResponse.json({ success: true, data: { streamToken: "test-token", expiresIn: 60 } });
  }),
);
