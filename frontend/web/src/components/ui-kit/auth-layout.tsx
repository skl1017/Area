// The frame of the pages before an account: the form on a white sheet, and
// beside it, from `lg`, the leaf-green demonstration of what AREA does.
import type { ReactNode } from 'react'
import { RelayDemo } from '@/components/ui-kit/relay-demo'

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-12">
      <div className="rounded-3xl bg-card p-6 shadow-sheet sm:p-9">{children}</div>
      <div className="hidden lg:block">
        <RelayDemo />
      </div>
    </div>
  )
}
