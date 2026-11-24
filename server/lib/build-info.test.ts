import { describe, expect, it } from "vitest";
import { readBuildInfo } from "./build-info";

describe("readBuildInfo", () => {
  it("reports the commit Railway deployed, with an 8-char short form", () => {
    const info = readBuildInfo({ RAILWAY_GIT_COMMIT_SHA: "399a086cbc18d44440bd72c03e07d6e5f182cc88" });
    expect(info.commit).toBe("399a086cbc18d44440bd72c03e07d6e5f182cc88");
    expect(info.shortCommit).toBe("399a086c");
  });

  it("carries branch, deployment and environment through", () => {
    const info = readBuildInfo({
      RAILWAY_GIT_BRANCH: "main",
      RAILWAY_DEPLOYMENT_ID: "dep_123",
      RAILWAY_ENVIRONMENT_NAME: "production",
    });
    expect(info).toMatchObject({ branch: "main", deploymentId: "dep_123", environment: "production" });
  });

  it("lets BUILD_COMMIT_SHA win, for hosts that aren't Railway", () => {
    const info = readBuildInfo({ BUILD_COMMIT_SHA: "aaaaaaaa1111", RAILWAY_GIT_COMMIT_SHA: "bbbbbbbb2222" });
    expect(info.commit).toBe("aaaaaaaa1111");
  });

  it("returns nulls off Railway rather than a misleading placeholder", () => {
    expect(readBuildInfo({})).toEqual({
      commit: null,
      shortCommit: null,
      branch: null,
      deploymentId: null,
      environment: null,
    });
  });

  it("treats blank vars as absent", () => {
    expect(readBuildInfo({ RAILWAY_GIT_COMMIT_SHA: "   ", RAILWAY_GIT_BRANCH: "" })).toMatchObject({
      commit: null,
      shortCommit: null,
      branch: null,
    });
  });

  it("never exposes the commit message or author of a private repo", () => {
    const info = readBuildInfo({
      RAILWAY_GIT_COMMIT_SHA: "399a086c",
      RAILWAY_GIT_COMMIT_MESSAGE: "fix: secret-sounding internal work",
      RAILWAY_GIT_AUTHOR: "octocat",
    });
    expect(JSON.stringify(info)).not.toContain("secret-sounding");
    expect(JSON.stringify(info)).not.toContain("octocat");
  });
});
