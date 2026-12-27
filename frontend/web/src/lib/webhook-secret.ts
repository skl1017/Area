// 32 hex chars from the Web Crypto API (within hook-service 16–256 limits).
export function generateWebhookSecret(): string {
  return crypto.randomUUID().replaceAll('-', '')
}
