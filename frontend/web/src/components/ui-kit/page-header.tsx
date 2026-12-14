import { type ReactNode, type Ref, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

type PageHeaderProps = {
  title: string
  description?: string
  // Page-level buttons (create…), aligned to the end.
  actions?: ReactNode
  // Moves the focus to the title when it appears, so screen readers announce
  // a screen that replaced another one (e.g. after a form).
  focusOnMount?: boolean
  // Where to send the focus when what had it disappears (a deleted row…).
  ref?: Ref<HTMLHeadingElement>
}

function focusElement(element: HTMLElement | null): void {
  element?.focus()
}

// The h1 of every page, also the document title (WCAG 2.4.2). Static: never a
// skeleton, even while data loads.
export function PageHeader({ title, description, actions, focusOnMount, ref }: PageHeaderProps) {
  const { t } = useTranslation()
  const appName = t('app.name')

  useEffect(() => {
    document.title = `${title} · ${appName}`
  }, [title, appName])

  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1
          ref={focusOnMount ? focusElement : ref}
          tabIndex={-1}
          className="font-heading text-3xl font-bold"
        >
          {title}
        </h1>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  )
}
