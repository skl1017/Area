import { Link, type LinkProps } from '@tanstack/react-router'
import { cn } from 'cn'
import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Logo } from '@/components/logo'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '@/hooks/use-media-query'
import { useIsLoggedIn } from '@/hooks/use-session'

const Rail = lazy(() => import('@/components/rail'))
const CompactBar = lazy(() => import('@/components/compact-bar'))

// The rail while its module loads: same width, colour and logo.
function RailPlaceholder() {
  const { t } = useTranslation()
  return (
    <div className="fixed inset-y-0 left-0 z-30 w-rail bg-sidebar px-4 py-6 text-sidebar-accent">
      <span className="block px-2.5">
        <Logo name={t('app.name')} />
      </span>
    </div>
  )
}

// The mobile bar while its module loads: same height and colour.
function CompactBarPlaceholder() {
  const { t } = useTranslation()
  return (
    <div className="sticky top-0 z-30 flex h-16 items-center bg-sidebar px-4 text-sidebar-accent">
      <Logo name={t('app.name')} />
    </div>
  )
}

function TopLink(props: LinkProps & { children: string }) {
  return (
    <Link
      className="rounded-full px-3.5 py-2 text-[0.95rem] font-medium text-muted-foreground transition-colors duration-200 hover:bg-accent hover:text-foreground aria-[current=page]:text-foreground"
      {...props}
    />
  )
}

// Logged out: a light bar with the way in.
function PublicBar() {
  const { t } = useTranslation()
  const desktop = useIsDesktop()
  return (
    <header className="mx-auto flex w-full max-w-content items-center gap-x-3 px-5 py-5 sm:gap-x-6 md:px-10">
      <Link to="/" className="rounded-xl text-primary">
        <Logo name={t('app.name')} />
      </Link>
      <nav aria-label={t('nav.label')} className="hidden flex-1 items-center gap-1 sm:flex">
        <TopLink to="/" activeOptions={{ exact: true }}>
          {t('nav.home')}
        </TopLink>
        <TopLink to="/login">{t('nav.login')}</TopLink>
      </nav>
      <LanguageSwitcher compact={!desktop} className="ml-auto sm:ml-0" />
      <Button asChild variant="action">
        <Link to="/register">{t('nav.register')}</Link>
      </Button>
    </header>
  )
}

export function AppHeader() {
  const loggedIn = useIsLoggedIn()
  const desktop = useIsDesktop()

  if (!loggedIn) return <PublicBar />
  if (desktop) {
    return (
      <Suspense fallback={<RailPlaceholder />}>
        <Rail />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={<CompactBarPlaceholder />}>
      <CompactBar />
    </Suspense>
  )
}

// Room for the fixed rail next to the page, logged in on `md` and up.
export function useRailOffset(): string {
  const loggedIn = useIsLoggedIn()
  return cn(loggedIn && 'md:pl-rail')
}
