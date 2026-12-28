import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowRightIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui-kit/page-header'
import { RelayDemo } from '@/components/ui-kit/relay-demo'
import { ServiceList } from '@/features/catalog/service-list'
import { ServiceMarquee } from '@/features/catalog/service-marquee'
import { useIsLoggedIn } from '@/hooks/use-session'

export const Route = createFileRoute('/')({
  component: HomePage,
})

// Logged out, the page opens on what AREA does and the way in.
function Welcome() {
  const { t } = useTranslation()
  return (
    <section className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-14">
      <div className="flex flex-col gap-8">
        <PageHeader size="hero" title={t('home.title')} description={t('auth.panel.text')} />
        <div className="flex flex-wrap gap-3">
          <Button asChild variant="action" size="lg">
            <Link to="/register">
              {t('home.start')}
              <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link to="/login">{t('nav.login')}</Link>
          </Button>
        </div>
      </div>
      <RelayDemo intro={false} />
    </section>
  )
}

function HomePage() {
  const { t } = useTranslation()
  const loggedIn = useIsLoggedIn()
  return (
    <>
      {loggedIn ? (
        <PageHeader title={t('home.title')} description={t('home.introLoggedIn')} />
      ) : (
        <Welcome />
      )}
      <section
        className={loggedIn ? 'flex flex-col gap-5' : 'flex flex-col gap-5 border-t pt-8'}
        aria-labelledby="services-title"
      >
        <h2
          id="services-title"
          className="font-heading text-2xl font-extrabold tracking-tight md:text-3xl"
        >
          {loggedIn ? t('home.servicesTitle') : t('home.worksWithTitle')}
        </h2>
        {loggedIn ? (
          <ServiceList labelledBy="services-title" />
        ) : (
          <ServiceMarquee labelledBy="services-title" />
        )}
      </section>
    </>
  )
}
