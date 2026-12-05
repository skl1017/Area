import { createTransport } from "nodemailer";
import { MAIL_FROM, SMTP_URL, WEB_URL } from "./env.js";
import { log } from "./logger.js";

export type Locale = "fr" | "en";

export type Mail = { to: string; subject: string; text: string };

// Without SMTP_URL, e-mails are logged instead of being sent: the confirmation
// link can be read from the logs when running without Compose.
const transport = SMTP_URL ? createTransport(SMTP_URL) : null;

// Replaced in tests to read the e-mails that would have been sent.
export const mailer = {
  async send(mail: Mail): Promise<void> {
    if (!transport) {
      log("e-mail not sent (SMTP_URL empty)", { ...mail });
      return;
    }
    await transport.sendMail({ from: MAIL_FROM, ...mail });
  },
};

const VERIFICATION_TEMPLATES: Record<
  Locale,
  (link: string) => Omit<Mail, "to">
> = {
  fr: (link) => ({
    subject: "Confirmez votre adresse e-mail AREA",
    text: `Bonjour,\n\nConfirmez votre adresse e-mail en ouvrant ce lien, valable 24 heures :\n\n${link}\n\nSi vous n'avez pas créé de compte AREA, ignorez cet e-mail.\n`,
  }),
  en: (link) => ({
    subject: "Confirm your AREA e-mail address",
    text: `Hello,\n\nConfirm your e-mail address by opening this link, valid for 24 hours:\n\n${link}\n\nIf you did not create an AREA account, ignore this e-mail.\n`,
  }),
};

export async function sendVerificationEmail(
  to: string,
  locale: Locale,
  token: string,
): Promise<void> {
  const link = `${WEB_URL}/verify-email?token=${encodeURIComponent(token)}`;
  await mailer.send({ to, ...VERIFICATION_TEMPLATES[locale](link) });
}
