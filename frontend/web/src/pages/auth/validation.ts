// Client-side checks mirroring the contract (RegisterInput, LoginInput), so
// errors are shown in the app's language before any request. The server
// still validates everything.

export const PASSWORD_MIN = 12
export const PASSWORD_MAX = 128

// Same intent as `format: email`: something@something.something.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_PATTERN.test(value)
}

export function isPasswordLongEnough(value: string): boolean {
  return value.length >= PASSWORD_MIN && value.length <= PASSWORD_MAX
}

// Where to go after login: only a path of this site, never another origin
// (`//evil.example` is protocol-relative, so it is refused too).
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}
