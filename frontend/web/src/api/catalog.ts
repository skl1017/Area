import { useTranslation } from 'react-i18next'
import type { components } from './generated/workflow'
import { workflowApi } from './client'

export type CatalogService = components['schemas']['CatalogService']

// The catalog is the only source of services: never list them in the client.
export function useCatalog() {
  return workflowApi.useQuery('get', '/api/v1/catalog', {}, { staleTime: 5 * 60_000 })
}

// Labels of catalog keys (`nameKey`…) in the page language. Falls back to the
// given text while loading or when a key is missing.
export function useCatalogLabel(): (key: string, fallback: string) => string {
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage === 'en' ? 'en' : 'fr'
  const labels = workflowApi.useQuery(
    'get',
    '/api/v1/catalog/i18n/{locale}',
    { params: { path: { locale } } },
    { staleTime: 5 * 60_000 },
  )
  return (key, fallback) => labels.data?.[key] ?? fallback
}
