import { useTranslation } from 'react-i18next'
import { NavLink, Outlet } from 'react-router'
import { LanguageSwitcher } from './LanguageSwitcher'

export function Layout() {
  const { t } = useTranslation()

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
        </nav>
        <LanguageSwitcher />
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-content p-6 focus:outline-none">
        <Outlet />
      </main>
    </>
  )
}
