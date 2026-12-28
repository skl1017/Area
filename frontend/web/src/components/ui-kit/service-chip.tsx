// A service's colour tile: a seed-packet ink picked from its id (stable, never
// a hard-coded list of services) and two letters of its name. A known brand
// or built-in glyph replaces the monogram.
import { cn } from 'cn'
import { type LucideIcon, WebhookIcon } from 'lucide-react'
import { type SimpleIcon, siGithub } from 'simple-icons'

const INKS = [
  'bg-packet-1',
  'bg-packet-2',
  'bg-packet-3',
  'bg-packet-4',
  'bg-packet-5',
  'bg-packet-6',
] as const

function inkOf(serviceId: string): string {
  let hash = 0
  for (const char of serviceId) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return INKS[hash % INKS.length] ?? 'bg-packet-1'
}

// Initials of the words ("Built-in" → BI), else of the capitals ("GitHub" →
// GH), else the first two letters ("discord" → DI).
function monogram(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length >= 2)
    return words
      .slice(0, 2)
      .map((word) => word.charAt(0))
      .join('')
      .toUpperCase()
  const word = words[0] ?? name
  const capitals = word.match(/\p{Lu}/gu) ?? []
  if (capitals.length >= 2) return capitals.slice(0, 2).join('')
  return word.slice(0, 2).toUpperCase()
}

type ServiceChipProps = {
  serviceId: string
  name: string
  size?: 'sm' | 'default' | 'lg'
  className?: string
}

// Lookup by catalog service id. Named imports keep unused brands out of the bundle.
const BRAND_ICONS: Partial<Record<string, SimpleIcon>> = {
  github: siGithub,
}

const SERVICE_GLYPHS: Partial<Record<string, LucideIcon>> = {
  webhook: WebhookIcon,
}

function glyphSize(size: ServiceChipProps['size']): string {
  if (size === 'sm') return 'size-3.5'
  if (size === 'lg') return 'size-7'
  return 'size-5'
}

function BrandMark({ path, className }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

// Decorative: the service's name is always written next to it.
export function ServiceChip({ serviceId, name, size = 'default', className }: ServiceChipProps) {
  const brand = BRAND_ICONS[serviceId]
  const Glyph = SERVICE_GLYPHS[serviceId]
  const iconClass = glyphSize(size)
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-center font-extrabold tracking-tight text-packet-foreground select-none',
        size === 'sm' && 'size-6 rounded-md text-[0.625rem]',
        size === 'default' && 'size-10 rounded-xl text-sm',
        size === 'lg' && 'size-14 rounded-2xl text-lg',
        inkOf(serviceId),
        className,
      )}
    >
      {brand ? (
        <BrandMark path={brand.path} className={iconClass} />
      ) : Glyph ? (
        <Glyph className={iconClass} aria-hidden />
      ) : (
        monogram(name)
      )}
    </span>
  )
}

// The service of a node type (`github.issue_opened` → `github`).
export function serviceIdOf(nodeType: string): string {
  return nodeType.split('.')[0] ?? nodeType
}
