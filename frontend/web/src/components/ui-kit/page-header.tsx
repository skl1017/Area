import { cn } from 'cn'
import { type ReactNode, type Ref, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

type PageHeaderProps = {
  title: string
  // A sentence about the page's state; may highlight a name.
  description?: ReactNode
  // Facts about the page's subject (recent activity…), under the description.
  meta?: ReactNode
  // Page-level buttons (create…), aligned to the end.
  actions?: ReactNode
  // Moves the focus to the title when it appears, so screen readers announce
  // a screen that replaced another one (e.g. after a form).
  focusOnMount?: boolean
  // `hero`: the opening of a page meant to persuade (the home page logged out).
  size?: 'default' | 'hero'
  // Where to send the focus when what had it disappears (a deleted row…).
  ref?: Ref<HTMLHeadingElement>
}

function focusElement(element: HTMLElement | null): void {
  element?.focus()
}

// The h1 of every page, also the document title (WCAG 2.4.2). Static: never a
// skeleton, even while data loads.
export function PageHeader({
  title,
  description,
  meta,
  actions,
  focusOnMount,
  size = 'default',
  ref,
}: PageHeaderProps) {
  const { t } = useTranslation()
  const appName = t('app.name')

  useEffect(() => {
    document.title = `${title} · ${appName}`
  }, [title, appName])

  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="flex min-w-0 max-w-3xl flex-col gap-3">
        <h1
          ref={focusOnMount ? focusElement : ref}
          tabIndex={-1}
          className={cn(
            'font-heading leading-[1.02] font-extrabold tracking-[-0.03em]',
            size === 'hero' ? 'text-5xl md:text-7xl' : 'text-4xl md:text-5xl',
          )}
        >
          {title}
        </h1>
        {description && (
          <p
            className={cn(
              'text-pretty text-muted-foreground',
              size === 'hero' ? 'max-w-xl text-xl' : 'text-lg',
            )}
          >
            {description}
          </p>
        )}
        {meta}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </header>
  )
}
