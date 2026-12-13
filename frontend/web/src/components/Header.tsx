import { useTranslation } from 'react-i18next'
import { NavLink, useNavigate } from 'react-router'
import { useLogout } from '../api/auth'
import { clearSession, getRefreshToken } from '../auth/session'
import { useIsLoggedIn } from '../auth/useSession'
import { Button } from './Button'
import { LanguageSwitcher } from './LanguageSwitcher'

const NAV_LINK = 'underline aria-[current=page]:font-bold'

export function Header() {
  const { t } = useTranslation()
  const loggedIn = useIsLoggedIn()
  const navigate = useNavigate()
  const revoke = useLogout()

  function logout() {
    const refreshToken = getRefreshToken()
    clearSession()
    navigate('/login')
    if (refreshToken) revoke.mutate({ refreshToken })
  }

  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-4 border-b border-border px-6 py-4">
      <span className="font-bold">{t('app.name')}</span>
      <nav className="flex flex-1 flex-wrap gap-x-4 gap-y-2" aria-label={t('nav.label')}>
        <NavLink to="/" end className={NAV_LINK}>
          {t('nav.home')}
        </NavLink>
        {loggedIn && (
          <>
            <NavLink to="/connections" className={NAV_LINK}>
              {t('nav.connections')}
            </NavLink>
            <NavLink to="/runs" className={NAV_LINK}>
              {t('nav.runs')}
            </NavLink>
          </>
        )}
        {!loggedIn && (
          <>
            <NavLink to="/login" className={NAV_LINK}>
              {t('nav.login')}
            </NavLink>
            <NavLink to="/register" className={NAV_LINK}>
              {t('nav.register')}
            </NavLink>
          </>
        )}
      </nav>
      {loggedIn && <Button onClick={logout}>{t('nav.logout')}</Button>}
      <LanguageSwitcher />
    </header>
  )
}
