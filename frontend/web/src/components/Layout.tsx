import { useTranslation } from 'react-i18next'
import { NavLink, Outlet, useNavigate } from 'react-router'
import { rawAuthClient } from '../api/raw'
import { clearSession, getRefreshToken } from '../auth/session'
import { useIsLoggedIn } from '../auth/useSession'
import { LanguageSwitcher } from './LanguageSwitcher'

export function Layout() {
  const { t } = useTranslation()
  const loggedIn = useIsLoggedIn()
  const navigate = useNavigate()

  async function logout() {
    const refreshToken = getRefreshToken()
    clearSession()
    navigate('/login')
    // Revokes the session on the server. Always 204; a failure only leaves a
    // refresh token that nobody holds any more, so it is not shown.
    if (refreshToken) {
      await rawAuthClient.POST('/api/v1/auth/logout', { body: { refreshToken } }).catch(() => {})
    }
  }

  return (
    <>
      <a
        className="absolute -top-12 left-4 bg-inverse-surface px-4 py-2 text-inverse-fg focus:top-4"
        href="#main"
      >
        {t('app.skipToContent')}
      </a>
      <header className="flex flex-wrap items-center gap-x-8 gap-y-4 border-b border-border px-6 py-4">
        <span className="font-bold">{t('app.name')}</span>
        <nav className="flex-1" aria-label={t('nav.label')}>
          <NavLink to="/" end className="underline aria-[current=page]:font-bold">
            {t('nav.home')}
          </NavLink>
          {!loggedIn && (
            <>
              <NavLink to="/login">{t('nav.login')}</NavLink>
              <NavLink to="/register">{t('nav.register')}</NavLink>
            </>
          )}
        </nav>
        {loggedIn && (
          <button type="button" onClick={() => void logout()}>
            {t('nav.logout')}
          </button>
        )}
        <LanguageSwitcher />
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-content p-6 focus:outline-none">
        <Outlet />
      </main>
    </>
  )
}
