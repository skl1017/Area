// Where to go after login: only a path of this site, never another origin.
// `//evil.example` and `/\evil.example` are both read as another host by
// browsers, so they are refused too.
export function safeNext(next: string | null | undefined): string {
  if (!next?.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/'
  return next
}
