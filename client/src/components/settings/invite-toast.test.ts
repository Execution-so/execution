import { beforeEach, describe, expect, it, vi } from "vitest";

const { success } = vi.hoisted(() => ({ success: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success } }));

import { toastInviteLink } from "./invite-toast";

beforeEach(() => success.mockClear());

describe("toastInviteLink", () => {
  it("stays out of the way when the invitation was mailed", () => {
    expect(toastInviteLink({ invitation: { id: "inv1" } }, "a@b.co")).toBe(false);
    expect(toastInviteLink(undefined, "a@b.co")).toBe(false);
    expect(success).not.toHaveBeenCalled();
  });

  it("hands the admin the link to copy when the server has no email", () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const url = "http://localhost:3000/invitations/tok_abc";

    expect(toastInviteLink({ invitation: { id: "inv1", acceptUrl: url } }, "a@b.co")).toBe(true);

    const [title, options] = success.mock.calls[0]!;
    expect(title).toBe("Invitation created for a@b.co");
    expect(options.duration).toBe(Infinity);
    options.action.onClick();
    expect(writeText).toHaveBeenCalledWith(url);
    vi.unstubAllGlobals();
  });

  it("falls back to the native prompt where the clipboard API does not exist", () => {
    vi.stubGlobal("navigator", {});
    const prompt = vi.fn();
    vi.stubGlobal("prompt", prompt);
    const url = "http://192.168.1.20:3000/invitations/tok_abc";

    toastInviteLink({ invitation: { acceptUrl: url } }, "a@b.co");
    success.mock.calls[0]![1].action.onClick();

    expect(prompt).toHaveBeenCalledWith("Copy the invite link", url);
    vi.unstubAllGlobals();
  });
});
