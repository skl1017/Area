import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { calculateJwkThumbprint, exportJWK } from "jose";
import { JWT_PRIVATE_KEY_FILE } from "./env.js";
import { log } from "./logger.js";

// The Ed25519 key that signs access tokens. T034 replaces this file with
// several mounted keys, rotation and the JWKS; the `kid` is already the
// RFC 7638 thumbprint announced in doc/ARCHITECTURE.md.

function loadPrivateKey(): KeyObject {
  if (!JWT_PRIVATE_KEY_FILE) {
    log("JWT_PRIVATE_KEY_FILE empty: ephemeral signing key (development only)");
    return generateKeyPairSync("ed25519").privateKey;
  }
  const key = createPrivateKey(readFileSync(JWT_PRIVATE_KEY_FILE));
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error("JWT_PRIVATE_KEY_FILE is not an Ed25519 key");
  }
  return key;
}

export const signingKey: KeyObject = loadPrivateKey();
export const signingKid: string = await calculateJwkThumbprint(
  await exportJWK(createPublicKey(signingKey)),
);
