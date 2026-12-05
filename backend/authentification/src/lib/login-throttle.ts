// Progressive slowdown of the local login, per e-mail address: the first
// FREE_FAILURES failed attempts are free, then each new failure locks the
// address for twice as long as the previous one, up to MAX_LOCK_MS.
// A successful login resets the counter.
//
// In memory: enough while auth-service runs a single instance (MVP). With
// several instances, the counters must move to Postgres.

const FREE_FAILURES = 5;
const BASE_LOCK_MS = 1_000;
const MAX_LOCK_MS = 15 * 60_000;
// An entry without failure for that long is forgotten.
const FORGET_AFTER_MS = 60 * 60_000;
const MAX_ENTRIES = 100_000;

type Entry = { failures: number; lockedUntil: number; lastFailure: number };

const entries = new Map<string, Entry>();

function key(email: string): string {
  return email.toLowerCase();
}

// Seconds before the next attempt is allowed, or 0 when it is allowed now.
export function retryAfterSeconds(email: string, now = Date.now()): number {
  const entry = entries.get(key(email));
  if (!entry || entry.lockedUntil <= now) return 0;
  return Math.ceil((entry.lockedUntil - now) / 1000);
}

export function recordFailure(email: string, now = Date.now()): void {
  const k = key(email);
  let entry = entries.get(k);
  if (!entry || now - entry.lastFailure > FORGET_AFTER_MS) {
    entry = { failures: 0, lockedUntil: 0, lastFailure: now };
  }
  entry.failures += 1;
  entry.lastFailure = now;
  const extra = entry.failures - FREE_FAILURES;
  if (extra > 0) {
    entry.lockedUntil =
      now + Math.min(BASE_LOCK_MS * 2 ** (extra - 1), MAX_LOCK_MS);
  }
  entries.delete(k); // re-insert: the Map stays ordered by last failure
  entries.set(k, entry);
  prune(now);
}

export function recordSuccess(email: string): void {
  entries.delete(key(email));
}

// Drops forgotten entries (oldest first) and bounds memory.
function prune(now: number): void {
  for (const [k, entry] of entries) {
    const forgotten = now - entry.lastFailure > FORGET_AFTER_MS;
    if (!forgotten && entries.size <= MAX_ENTRIES) break;
    entries.delete(k);
  }
}

// Tests only.
export function resetLoginThrottle(): void {
  entries.clear();
}
