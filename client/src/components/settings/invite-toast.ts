import { toast } from "sonner";

/**
 * A server with no email set up returns the accept link instead of mailing it.
 * Hands that link to the admin and returns true. Returns false when the
 * invitation was mailed, so the caller says "sent" as before.
 */
export function toastInviteLink(result: unknown, email: string): boolean {
  const acceptUrl = (result as { invitation?: { acceptUrl?: string } } | undefined)?.invitation
    ?.acceptUrl;
  if (!acceptUrl) return false;

  toast.success(`Invitation created for ${email}`, {
    description:
      "This server has no email set up, so nothing was sent. Copy the link and pass it on yourself. It is also in the server log.",
    duration: Infinity,
    action: {
      label: "Copy link",
      onClick: () => {
        // ponytail: plain http on a LAN address has no clipboard API, so the
        // native prompt is the fallback. Swap for an inline field if it grates.
        if (navigator.clipboard) void navigator.clipboard.writeText(acceptUrl);
        else window.prompt("Copy the invite link", acceptUrl);
      },
    },
  });
  return true;
}
