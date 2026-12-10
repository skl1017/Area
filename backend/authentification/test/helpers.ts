import { vi } from "vitest";
import { app } from "../src/app.js";
import { mailer, type Mail } from "../src/lib/mailer.js";

export const BASE = "/api/v1/auth";

export function post(path: string, body: unknown): Promise<Response> {
  return Promise.resolve(
    app.request(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

// Captures e-mails instead of sending them.
export function captureMails(): Mail[] {
  const sent: Mail[] = [];
  vi.spyOn(mailer, "send").mockImplementation(async (mail) => {
    sent.push(mail);
  });
  return sent;
}

export function tokenFrom(mail: Mail | undefined): string {
  const match = mail?.text.match(/verify-email\?token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error("no confirmation link in the e-mail");
  return match[1];
}

// Registers an account and confirms it; returns the confirmation e-mails sent.
export async function registerVerified(
  email: string,
  password: string,
): Promise<void> {
  const mails = captureMails();
  await post("/register", { email, password });
  await post("/verify-email", { token: tokenFrom(mails.at(-1)) });
}
