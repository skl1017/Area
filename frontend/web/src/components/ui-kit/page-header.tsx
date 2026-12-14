import type { ReactNode } from 'react'

type PageHeaderProps = {
  title: string
  description?: string
  // Page-level buttons (create…), aligned to the end.
  actions?: ReactNode
  // Moves the focus to the title when it appears, so screen readers announce
  // a screen that replaced another one (e.g. after a form).
  focusOnMount?: boolean
}

function focusElement(element: HTMLElement | null): void {
  element?.focus()
}

// The h1 of every page. Static: never a skeleton, even while data loads.
export function PageHeader({ title, description, actions, focusOnMount }: PageHeaderProps) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1
          ref={focusOnMount ? focusElement : undefined}
          tabIndex={focusOnMount ? -1 : undefined}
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
