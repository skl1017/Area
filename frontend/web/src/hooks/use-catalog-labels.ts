import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogTranslationsQuery } from '@/api/catalog'
import { currentLanguage } from '@/i18n'

export type CatalogLabel = (key: string, fallback: string) => string

// Labels of the catalog (`nameKey`, `descriptionKey`, `labelKey`) in the
// language of the page, from GET /api/v1/catalog/i18n/{locale}. While another
// language loads, the previous one stays; without translations, `fallback`
// (an id or a key) stands in.
export function useCatalogLabels(): CatalogLabel {
  // Renders again when the language changes.
  useTranslation()
  const { data, error } = useQuery({
    ...catalogTranslationsQuery(currentLanguage()),
    placeholderData: keepPreviousData,
  })

  useEffect(() => {
    if (error) console.warn('Catalog translations unavailable, showing ids', error)
  }, [error])

  return useCallback((key, fallback) => data?.[key] ?? fallback, [data])
}
