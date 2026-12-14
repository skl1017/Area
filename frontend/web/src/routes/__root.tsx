import type { Session } from '@area/shared/session'
import type { QueryClient } from '@tanstack/react-query'
import { createRootRouteWithContext, Outlet, useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { AppHeader } from '@/components/app-header'
import { NotFoundPage } from '@/components/not-found-page'
import { Toaster } from '@/components/ui/sonner'

// What every route's beforeLoad and loader receive (router.tsx).
export type RouterContext = {
  queryClient: QueryClient
  session: Session
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
})

// Frame of every page: skip link, header, then the page of the current route.
function RootLayout() {
  const { t } = useTranslation()
  const router = useRouter()
  const { session } = Route.useRouteContext()

  // A login, a logout (here or in another tab) or a rejected token re-runs
  // the guards: a protected page never stays on screen without a session.
  useEffect(() => session.subscribe(() => void router.invalidate()), [router, session])

  return (
    <>
      <a
        href="#main"
        className="absolute -top-12 left-4 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:top-4"
      >
        {t('app.skipToContent')}
      </a>
      <AppHeader />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-content flex-col gap-6 p-6"
      >
        <Outlet />
      </main>
      <Toaster />
    </>
  )
}
