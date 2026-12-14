import { z } from 'zod'

// Where to go after login: only a path of this site, never another origin.
// `//evil.example` and `/\evil.example` are both read as another host by
// browsers, so they are refused too.
const internalPath = z
  .string()
  .startsWith('/')
  .refine((path) => !path.startsWith('//') && !path.startsWith('/\\'))

export function safeNext(next: string | null): string {
  const result = internalPath.safeParse(next)
  return result.success ? result.data : '/'
}
