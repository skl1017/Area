import { cn } from 'cn'

// The AREA mark: a sun and a sprouting leaf. Decorative: the word next to it
// carries the name.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('size-8 shrink-0', className)}>
      <circle cx="10" cy="22" r="7" className="fill-running" />
      <path d="M16 22c0-9.5 5.4-15 13-16-1.1 8.6-5.4 14-13 16z" className="fill-success" />
      <path
        d="M16.6 21.4c2.6-4.2 5.8-7.5 9.4-10"
        className="fill-none stroke-sidebar stroke-[1.4]"
        strokeLinecap="round"
      />
      <circle cx="10" cy="22" r="2.4" className="fill-sidebar" />
    </svg>
  )
}

// The word is the app name lowercased by CSS: screen readers still read it as written.
export function Logo({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className="text-2xl leading-none font-extrabold tracking-tight lowercase">{name}</span>
    </span>
  )
}
