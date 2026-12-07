import { useTranslation } from 'react-i18next'
import { workflowApi } from '../api/client'

export function HomePage() {
  const { t } = useTranslation()
  // The service list always comes from the catalog, never from the client.
  const catalog = workflowApi.useQuery('get', '/api/v1/catalog')

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">{t('home.title')}</h1>
      <p>{t('home.intro')}</p>

      <section className="flex flex-col gap-2" aria-labelledby="services-title">
        <h2 id="services-title" className="text-2xl font-bold">
          {t('home.servicesTitle')}
        </h2>
        {catalog.isPending ? (
          <p role="status">{t('home.loading')}</p>
        ) : catalog.isError ? (
          <p role="alert">{t('home.error')}</p>
        ) : catalog.data.services.length === 0 ? (
          <p>{t('home.empty')}</p>
        ) : (
          <ul className="list-disc pl-6">
            {catalog.data.services.map((service) => (
              <li key={service.id}>{service.id}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
