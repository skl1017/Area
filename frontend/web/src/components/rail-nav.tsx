// The pieces of the leaf-green navigation shared by the desktop rail and the
// mobile menu sheet.

import { useQuery } from '@tanstack/react-query'
import {
  Link,
  type LinkProps,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { cn } from 'cn'
import {
  ActivityIcon,
  LayoutGridIcon,
  LogOutIcon,
  type LucideIcon,
  PlugIcon,
  WebhookIcon,
  WorkflowIcon,
} from 'lucide-react'
import { type CSSProperties, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { meQuery } from '@/api/auth'
import { Button } from '@/components/ui/button'
import { AvatarSkeleton, TextSkeleton } from '@/components/ui-kit/skeletons'
import { useLogout } from '@/features/auth/mutations'

type NavItem = {
  to: '/workflows' | '/webhooks' | '/runs' | '/connections' | '/'
  label: 'nav.workflows' | 'nav.webhooks' | 'nav.runs' | 'nav.connections' | 'nav.services'
  icon: LucideIcon
  exact?: boolean
}

const APP_NAV: readonly NavItem[] = [
  { to: '/workflows', label: 'nav.workflows', icon: WorkflowIcon },
  { to: '/webhooks', label: 'nav.webhooks', icon: WebhookIcon },
  { to: '/runs', label: 'nav.runs', icon: ActivityIcon },
  { to: '/connections', label: 'nav.connections', icon: PlugIcon },
  { to: '/', label: 'nav.services', icon: LayoutGridIcon, exact: true },
]

// Leaves for the login page first, so that a page holding unsaved changes
// (the builder's leave guard) can ask: the session only ends once the
// navigation goes ahead, before the login page's guard runs. Staying on the
// page keeps the session.
export function useLogOut(): () => void {
  const navigate = useNavigate()
  const router = useRouter()
  const logout = useLogout()
  const stopWaiting = useRef<(() => void) | null>(null)
  useEffect(() => () => stopWaiting.current?.(), [])

  return () => {
    stopWaiting.current?.()
    const stop = router.subscribe('onBeforeNavigate', ({ toLocation }) => {
      stop()
      if (stopWaiting.current === stop) stopWaiting.current = null
      if (toLocation.pathname === '/login') logout()
    })
    stopWaiting.current = stop
    void navigate({ to: '/login' })
  }
}

function useActiveIndex(): number {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  return APP_NAV.findIndex((item) =>
    item.exact ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`),
  )
}

function RailLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const { t } = useTranslation()
  const Icon = item.icon
  return (
    <Link
      to={item.to satisfies LinkProps['to']}
      activeOptions={{ exact: item.exact ?? false }}
      onClick={onNavigate}
      className="group relative flex h-11 items-center gap-3 rounded-xl px-3.5 text-[0.95rem] font-medium text-sidebar-muted transition-colors duration-300 hover:text-sidebar-foreground aria-[current=page]:text-sidebar-accent-foreground"
    >
      <Icon
        aria-hidden="true"
        className="size-[1.15rem] transition-transform duration-300 ease-out-expo group-hover:-rotate-6"
      />
      {t(item.label)}
    </Link>
  )
}

// The current page sits on a white pill that slides to it from the previous
// one; links are announced with aria-current="page".
export function RailNav({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation()
  const index = useActiveIndex()
  return (
    <nav aria-label={t('nav.label')} className="relative">
      <span
        aria-hidden="true"
        style={{ transform: `translateY(${Math.max(index, 0) * 3}rem)` } satisfies CSSProperties}
        className={cn(
          'absolute inset-x-0 top-0 h-11 rounded-xl bg-sidebar-accent shadow-sheet transition-[transform,opacity] duration-500 ease-out-expo',
          index < 0 && 'opacity-0',
        )}
      />
      <ul className="relative flex flex-col gap-1">
        {APP_NAV.map((item) => (
          <li key={item.label}>
            <RailLink item={item} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function LogOutButton({ onLogOut }: { onLogOut: () => void }) {
  const { t } = useTranslation()
  return (
    <Button
      variant="ghost"
      onClick={onLogOut}
      className="justify-start gap-3 px-3.5 text-sidebar-foreground hover:bg-sidebar-border hover:text-sidebar-foreground"
    >
      <LogOutIcon data-icon="inline-start" aria-hidden="true" />
      {t('nav.logout')}
    </Button>
  )
}

// Who is logged in: a sun-yellow initial and the account's e-mail.
export function UserCard() {
  const me = useQuery(meQuery())
  if (me.isPending) {
    return (
      <div className="flex items-center gap-3 px-3.5">
        <AvatarSkeleton />
        <div className="flex-1">
          <TextSkeleton lines={1} />
        </div>
      </div>
    )
  }
  if (!me.data) return null
  const { email } = me.data
  return (
    <div className="flex min-w-0 items-center gap-3 px-3.5">
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-sidebar-primary text-base font-extrabold text-sidebar-primary-foreground uppercase"
      >
        {email.charAt(0)}
      </span>
      <span className="min-w-0 truncate text-sm font-medium" title={email}>
        {email}
      </span>
    </div>
  )
}
