import { Resend } from "resend";
import { createTransport } from "nodemailer";
import { BRAND, BRAND_DOMAIN } from "@shared/brand";

interface Mail {
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  replyTo?: string;
}

// Prod sets EMAIL_FROM on Railway. Resend verified the ROOT domain (not a
// notifications subdomain), so the fallback mirrors that and only runs in dev.
const EMAIL_FROM = process.env.EMAIL_FROM || `${BRAND.name} <noreply@${BRAND_DOMAIN}>`;

/** Sends one mail and resolves to the provider's message id. Throws when the send fails. */
type Transport = (mail: Mail) => Promise<string | undefined>;

/** Resend on Cloud, any SMTP server on a self-hosted install, or nothing at all. */
function pickTransport(): Transport | null {
  if (process.env.RESEND_API_KEY) {
    const resend = new Resend(process.env.RESEND_API_KEY);
    return async (mail) => {
      const { data, error } = await resend.emails.send(mail);
      if (error) throw new Error(error.message);
      return data?.id;
    };
  }
  if (process.env.SMTP_URL) {
    // The fallback sender is the brand's own address. Somebody else's mail
    // server must never send as it, so SMTP needs an explicit EMAIL_FROM.
    if (!process.env.EMAIL_FROM) {
      console.warn("[email] SMTP_URL is set but EMAIL_FROM is not. Email stays off until both are set.");
      return null;
    }
    const smtp = createTransport(process.env.SMTP_URL);
    return async (mail) => (await smtp.sendMail(mail)).messageId;
  }
  return null;
}

const transport = pickTransport();

/**
 * False when this server has no way to send mail. Callers that mail a link
 * (invites, password resets) then say so on screen instead of "check your inbox".
 */
export const isEmailConfigured = () => transport !== null;

export interface SendEmailOptions {
  replyTo?: string;
  /** The link the mail exists to deliver. With no email set up it goes to the server log. */
  link?: string;
}

export async function sendEmail(
  to: string | string[],
  subject: string,
  html: string | Promise<string>,
  options?: SendEmailOptions,
): Promise<{ id: string } | null> {
  // An agent member's address ends in .invalid (decision 0015): nobody reads it.
  const recipients = (Array.isArray(to) ? to : [to]).filter((r) => !r.trim().toLowerCase().endsWith(".invalid"));
  if (recipients.length === 0) {
    void Promise.resolve(html).catch(() => {});
    console.log(`[email] Not sent, an agent member has no inbox: "${subject}"`);
    return null;
  }
  to = Array.isArray(to) ? recipients : recipients[0];

  if (!transport) {
    // The body is never awaited on this path; without this a failed render
    // would be an unhandled rejection, which ends the process.
    void Promise.resolve(html).catch(() => {});
    console.log(`[email] Not sent, no email is set up on this server: "${subject}" → ${to}`);
    if (options?.link) console.log(`[email] Link for ${to}: ${options.link}`);
    return null;
  }

  try {
    const id = await transport({
      from: EMAIL_FROM,
      to,
      subject,
      html: await html,
      ...(options?.replyTo ? { replyTo: options.replyTo } : {}),
    });
    console.log(`[email] Sent "${subject}" → ${to} (id: ${id})`);
    return id ? { id } : null;
  } catch (err) {
    console.error("[email] Send failed:", err);
    return null;
  }
}
