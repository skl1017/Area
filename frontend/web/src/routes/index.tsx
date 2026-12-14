import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '@/components/ui-kit/page-header'
import { ServiceList } from '@/features/catalog/service-list'

export const Route = createFileRoute('/')({
  component: HomePage,
})

function HomePage() {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader title={t('home.title')} description={t('home.intro')} />
      <section className="flex flex-col gap-2" aria-labelledby="services-title">
        <h2 id="services-title" className="font-heading text-2xl font-bold">
          {t('home.servicesTitle')}
        </h2>
        <ServiceList />
      </section>
    </>
  )
}
