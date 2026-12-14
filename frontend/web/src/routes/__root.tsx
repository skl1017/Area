import type { Session } from '@area/shared/session'
import type { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  Outlet,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { cn } from 'cn'
import { lazy, Suspense, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { AppHeader, useRailOffset } from '@/components/app-header'
import { NotFoundPage } from '@/components/not-found-page'

// What every route's beforeLoad and loader receive (router.tsx).
export type RouterContext = {
  queryClient: QueryClient
  session: Session
}

// Toasts only follow a user action: sonner stays out of the entry chunk.
const Toaster = lazy(() =>
  import('@/components/ui/sonner').then(({ Toaster }) => ({ default: Toaster })),
)

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
})

// Frame of every page: skip link, header, then the page of the current route.
function RootLayout() {
  const { t } = useTranslation()
  const router = useRouter()
  const { session, queryClient } = Route.useRouteContext()
  const railOffset = useRailOffset()
  // Each page rises in once when the path changes; search changes (a filter,
  // a page of a list) keep it still.
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  // A login, a logout (here or in another tab) or a rejected token re-runs
  // the guards: a protected page never stays on screen without a session.
  // When a session ends, whatever ended it, the cache of that account goes
  // with it: loaders read the cache first, the next account must not see it.
  // Another tab switching accounts goes through a logout too (see
  // lib/session.ts).
  useEffect(() => {
    let loggedIn = session.isLoggedIn()
    return session.subscribe(() => {
      const wasLoggedIn = loggedIn
      loggedIn = session.isLoggedIn()
      if (wasLoggedIn && !loggedIn) queryClient.clear()
      void router.invalidate()
    })
  }, [router, session, queryClient])

  return (
    <>
      <a
        href="#main"
        className="absolute -top-12 left-4 z-50 rounded-full bg-primary px-5 py-2.5 font-semibold text-primary-foreground focus:top-4"
      >
        {t('app.skipToContent')}
      </a>
      <AppHeader />
      <div className={cn('min-h-dvh', railOffset)}>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-content flex-col gap-8 px-5 py-8 md:px-10 md:py-12"
        >
          <div key={pathname} className="flex animate-rise flex-col gap-8">
            <Outlet />
          </div>
        </main>
      </div>
      <Suspense>
        <Toaster containerAriaLabel={t('app.notifications')} position="bottom-right" />
      </Suspense>
    </>
  )
}
