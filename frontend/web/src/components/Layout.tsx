import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router'
import { Header } from './Header'

// Frame of every page: skip link, header, then the page of the current route.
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
      <Header />
      <main id="main" tabIndex={-1} className="mx-auto max-w-content p-6 focus:outline-none">
        <Outlet />
      </main>
    </>
  )
}
