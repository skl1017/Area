// What AREA does, shown rather than told: a trigger, a condition and a
// reaction lighting up in turn as a run goes through them, over a calendar of
// runs. An illustration, captioned as such.
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { RunCalendar } from '@/components/ui-kit/run-calendar'
import { currentLanguage } from '@/i18n'
import type { DayRuns } from '@/lib/run-days'

// An illustration, not data: the panel says so in its caption.
const EXAMPLE_COUNTS = [2, 3, 1, 4, 3, 0, 0, 5, 9, 4, 3, 6, 1, 2] as const

function exampleDays(): DayRuns[] {
  const today = new Date()
  return EXAMPLE_COUNTS.map((count, index) => ({
    day: new Date(today.getFullYear(), today.getMonth(), today.getDate() - (13 - index)),
    count,
    failed: index === 8 ? 1 : 0,
    active: 0,
  }))
}

function RelayChain() {
  const { t } = useTranslation()
  const steps = [
    { kind: t('auth.panel.when'), text: t('auth.panel.whenText') },
    { kind: t('auth.panel.if'), text: t('auth.panel.ifText') },
    { kind: t('auth.panel.then'), text: t('auth.panel.thenText') },
  ]
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((step, index) => (
        <li key={step.kind} className="flex items-stretch gap-4">
          <span className="flex w-6 flex-col items-center">
            <span className="mt-5 size-3 shrink-0 rounded-full bg-sidebar-primary" />
            {index < steps.length - 1 && <span className="mt-1 w-0.5 flex-1 bg-sidebar-border" />}
          </span>
          <span
            style={{ animationDelay: `${index * 1.6}s` } satisfies CSSProperties}
            className="flex-1 animate-relay rounded-2xl bg-sidebar-accent px-5 py-4 text-lg tracking-tight text-sidebar-accent-foreground"
          >
            <strong className="font-extrabold">{step.kind}</strong>{' '}
            <span className="font-medium">{step.text}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

// `intro`: the panel's own headline, left out where the page already has one.
export function RelayDemo({ intro = true }: { intro?: boolean }) {
  const { t } = useTranslation()
  return (
    <aside
      aria-label={t('auth.panel.label')}
      data-slot="rail"
      className="flex flex-col gap-10 overflow-hidden rounded-3xl bg-sidebar p-8 text-sidebar-foreground sm:p-10"
    >
      {intro && (
        <div className="flex flex-col gap-3">
          <p className="text-3xl leading-[1.05] font-extrabold tracking-[-0.03em] text-balance text-sidebar-accent sm:text-4xl">
            {t('auth.panel.title')}
          </p>
          <p className="max-w-md text-lg text-sidebar-muted">{t('auth.panel.text')}</p>
        </div>
      )}
      <RelayChain />
      <figure className="flex flex-col gap-3 rounded-2xl bg-sidebar-border px-5 py-4">
        <RunCalendar days={exampleDays()} language={currentLanguage()} />
        <figcaption className="text-sm text-sidebar-muted">{t('auth.panel.caption')}</figcaption>
      </figure>
    </aside>
  )
}
