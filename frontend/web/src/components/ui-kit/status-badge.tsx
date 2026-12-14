import type { RunStatus, StepStatus } from '@area/shared/api/types'
import { cn } from 'cn'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

type Status = StepStatus | RunStatus

const VARIANTS: Record<Status, 'success' | 'destructive' | 'running' | 'outline' | 'secondary'> = {
  pending: 'outline',
  queued: 'outline',
  running: 'running',
  succeeded: 'success',
  failed: 'destructive',
  cancelled: 'secondary',
  skipped: 'secondary',
}

const DOTS: Record<Status, string> = {
  pending: 'border border-input',
  queued: 'border border-input',
  running: 'bg-running ring-1 ring-foreground animate-pulse-ring',
  succeeded: 'bg-success',
  failed: 'bg-destructive',
  cancelled: 'bg-muted-foreground',
  skipped: 'border border-muted-foreground',
}

export function StatusDot({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-2 shrink-0 rounded-full', DOTS[status], className)}
    />
  )
}

// A label turning over letter by letter, like a split-flap board, each time it
// is mounted (keyed on the status). Screen readers read the whole word.
function FlipLabel({ label }: { label: string }) {
  return (
    <span className="inline-flex">
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="inline-flex">
        {Array.from(label, (letter, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: letters of a fixed word, never reordered
            key={index}
            style={{ animationDelay: `${index * 28}ms` } satisfies CSSProperties}
            className="inline-block animate-flip whitespace-pre"
          >
            {letter}
          </span>
        ))}
      </span>
    </span>
  )
}

// The label turns over when a live run moves on.
export function StatusBadge({ status }: { status: Status }) {
  const { t } = useTranslation()
  return (
    <Badge variant={VARIANTS[status]}>
      <StatusDot status={status} />
      <FlipLabel key={status} label={t(`status.${status}`)} />
    </Badge>
  )
}
