import { createLink } from '@tanstack/react-router'
import { cn } from 'cn'
import type { ComponentProps } from 'react'

function UnderlinedAnchor({ className, children, ...anchor }: ComponentProps<'a'>) {
  return (
    <a className={cn('text-primary underline underline-offset-4', className)} {...anchor}>
      {children}
    </a>
  )
}

// A link inside text, underlined so it is not told apart by color alone
// (WCAG 1.4.1). Same props as TanStack Router's Link.
export const TextLink = createLink(UnderlinedAnchor)
