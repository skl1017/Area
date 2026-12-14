import { Link, type LinkComponentProps, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Button } from '@/components/ui/button'
import { useLogout } from '@/features/auth/mutations'
import { useIsLoggedIn } from '@/hooks/use-session'

// The current page is bold and announced as such (aria-current="page").
function NavLink(props: LinkComponentProps) {
  return (
    <Link className="underline-offset-4 hover:underline aria-[current=page]:font-bold" {...props} />
  )
}

export function AppHeader() {
  const { t } = useTranslation()
  const loggedIn = useIsLoggedIn()
  const navigate = useNavigate()
  const logout = useLogout()

  function logOut() {
    // The session is cleared before the request leaves: navigating right
    // away cannot bring the user back to a protected page.
    logout.mutate()
    void navigate({ to: '/login' })
  }

  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-4 border-b px-6 py-4">
      <span className="font-bold">{t('app.name')}</span>
      <nav className="flex flex-1 flex-wrap gap-x-4 gap-y-2" aria-label={t('nav.label')}>
        <NavLink to="/" activeOptions={{ exact: true }}>
          {t('nav.home')}
        </NavLink>
        {loggedIn ? (
          <>
            <NavLink to="/workflows">{t('nav.workflows')}</NavLink>
            <NavLink to="/connections">{t('nav.connections')}</NavLink>
          </>
        ) : (
          <>
            <NavLink to="/login">{t('nav.login')}</NavLink>
            <NavLink to="/register">{t('nav.register')}</NavLink>
          </>
        )}
      </nav>
      {loggedIn && (
        <Button variant="outline" onClick={logOut}>
          {t('nav.logout')}
        </Button>
      )}
      <LanguageSwitcher />
    </header>
  )
}
