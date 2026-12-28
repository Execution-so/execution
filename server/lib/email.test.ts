import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRAND, BRAND_DOMAIN } from "@shared/brand";

// vi.mock is hoisted above the imports, so the spies it closes over must be
// created with vi.hoisted (memory: a mocked `new X()` needs a real class stub).
const { send, createTransport, sendMail } = vi.hoisted(() => {
  const sendMail = vi.fn(async () => ({ messageId: "<smtp-1@mail.test>" }));
  return {
    send: vi.fn(async () => ({ data: { id: "em_1" }, error: null })),
    sendMail,
    createTransport: vi.fn(() => ({ sendMail })),
  };
});

vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));

vi.mock("nodemailer", () => ({ createTransport }));

/** Every env the module reads is stubbed, so a real key in `.env` cannot leak in. */
async function load(env: { RESEND_API_KEY?: string; SMTP_URL?: string; EMAIL_FROM?: string }) {
  vi.resetModules();
  vi.stubEnv("RESEND_API_KEY", env.RESEND_API_KEY ?? "");
  vi.stubEnv("SMTP_URL", env.SMTP_URL ?? "");
  vi.stubEnv("EMAIL_FROM", env.EMAIL_FROM ?? "");
  return await import("./email");
}

beforeEach(() => {
  send.mockClear();
  sendMail.mockClear();
  createTransport.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("EMAIL_FROM", () => {
  it("falls back to the brand display name on the root domain when unset", async () => {
    const { sendEmail } = await load({ RESEND_API_KEY: "re_test" });
    await sendEmail("to@example.com", "hi", "<p>x</p>");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      from: `${BRAND.name} <noreply@${BRAND_DOMAIN}>`,
    });
    expect(send.mock.calls[0]![0].from).toBe("Execution.so <noreply@execution.so>");
  });

  it("uses the env value verbatim when set", async () => {
    const { sendEmail } = await load({ RESEND_API_KEY: "re_test", EMAIL_FROM: "Acme <hello@acme.test>" });
    await sendEmail("to@example.com", "hi", "<p>x</p>");
    expect(send.mock.calls[0]![0].from).toBe("Acme <hello@acme.test>");
  });
});

describe("SMTP transport", () => {
  const smtp = { SMTP_URL: "smtps://user:secret@smtp.acme.test:465", EMAIL_FROM: "Acme <okrs@acme.test>" };

  it("sends through the SMTP server when there is no Resend key", async () => {
    const { sendEmail, isEmailConfigured } = await load(smtp);
    expect(isEmailConfigured()).toBe(true);

    const result = await sendEmail("to@example.com", "hi", Promise.resolve("<p>x</p>"), {
      replyTo: "reply@acme.test",
    });

    expect(createTransport).toHaveBeenCalledWith(smtp.SMTP_URL);
    expect(sendMail).toHaveBeenCalledWith({
      from: "Acme <okrs@acme.test>",
      to: "to@example.com",
      subject: "hi",
      html: "<p>x</p>",
      replyTo: "reply@acme.test",
    });
    expect(send).not.toHaveBeenCalled();
    expect(result).toEqual({ id: "<smtp-1@mail.test>" });
  });

  it("stays off without EMAIL_FROM, so a self-hosted server never sends as the brand", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sendEmail, isEmailConfigured } = await load({ SMTP_URL: smtp.SMTP_URL });

    expect(isEmailConfigured()).toBe(false);
    expect(await sendEmail("to@example.com", "hi", "<p>x</p>")).toBeNull();
    expect(createTransport).not.toHaveBeenCalled();
    expect(warn.mock.calls.join(" ")).toContain("EMAIL_FROM");
  });

  it("returns null when the SMTP server refuses the mail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendMail.mockRejectedValueOnce(new Error("550 relay denied"));
    const { sendEmail } = await load(smtp);
    expect(await sendEmail("to@example.com", "hi", "<p>x</p>")).toBeNull();
  });
});

describe("no email set up", () => {
  it("writes the link to the server log instead of sending", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { sendEmail, isEmailConfigured } = await load({});

    expect(isEmailConfigured()).toBe(false);
    const result = await sendEmail("to@example.com", "Reset your password", "<p>x</p>", {
      link: "http://localhost:3000/reset-password?token=abc",
    });

    expect(result).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
    const logged = log.mock.calls.join("\n");
    expect(logged).toContain("to@example.com");
    expect(logged).toContain("http://localhost:3000/reset-password?token=abc");
  });

  it("does not crash the process when the unsent body fails to render", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { sendEmail } = await load({});
    // An unawaited rejection would be an unhandledRejection, which ends the process.
    await expect(sendEmail("to@example.com", "hi", Promise.reject(new Error("render")))).resolves.toBeNull();
  });
});

// protects=decision 0015: an agent member's .invalid address never reaches a mail provider;
// fails_when=a reminder, digest or reset link is sent to agent-<id>@agents.invalid.
describe("agent member addresses", () => {
  it("sends nothing when every recipient is an agent", async () => {
    const { sendEmail } = await load({ RESEND_API_KEY: "re_test" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await sendEmail("agent-1@agents.invalid", "Reset", "<p>x</p>", { link: "https://x/reset?t=secret" });
    expect(result).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret");
  });

  it("sends to the people in a mixed list only", async () => {
    const { sendEmail } = await load({ RESEND_API_KEY: "re_test" });
    await sendEmail(["a@example.com", "agent-1@agents.INVALID", " agent-2@agents.invalid "], "Digest", "<p>x</p>");
    expect(send.mock.calls[0]![0].to).toEqual(["a@example.com"]);
  });
});
