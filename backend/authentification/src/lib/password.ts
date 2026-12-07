import { hash, verify } from "@node-rs/argon2";

// Argon2id with the OWASP minimum parameters (Password Storage Cheat Sheet):
// 19 MiB, 2 iterations, 1 lane. @node-rs/argon2 defaults to Argon2id.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

// Hash verified when the e-mail is unknown, so that the response time does not
// tell whether an account exists. Computed once, on first use.
let dummyHash: Promise<string> | undefined;

// `storedHash` null: unknown account. A dummy hash is still verified and the
// answer is always false.
export async function verifyPassword(
  storedHash: string | null,
  password: string,
): Promise<boolean> {
  if (storedHash === null) {
    dummyHash ??= hashPassword("dummy password, never matches");
    await verify(await dummyHash, password);
    return false;
  }
  return verify(storedHash, password);
}
