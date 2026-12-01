// A TypeScript service verifying tokens issued by the Go auth-service.
import { createRemoteJWKSet, jwtVerify } from "jose";

const issuer = "http://issuer:8080";
const jwks = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"));
const token = await (await fetch(issuer + "/token")).text();
const { payload, protectedHeader } = await jwtVerify(token, jwks, { issuer, audience: "area", algorithms: ["EdDSA"] });
console.log("TS verified", protectedHeader.alg, protectedHeader.kid, "sub=" + payload.sub);
try {
  await jwtVerify(token.slice(0, -4) + "AAAA", jwks, { issuer, audience: "area", algorithms: ["EdDSA"] });
  console.log("FAIL: tampered token accepted");
} catch (e) {
  console.log("TS refused tampered token:", (e as Error).name);
}
