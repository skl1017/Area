import type { CatalogService } from '@area/shared/api/types'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogTranslationsQuery } from '@/api/catalog'
import { currentLanguage } from '@/i18n'

// The name of a catalog service in the language of the page. Its id stands in
// when the server cannot give the translations.
export function useServiceName(): (service: CatalogService) => string {
  // Renders again when the language changes.
  useTranslation()
  const { data, error } = useQuery({
    ...catalogTranslationsQuery(currentLanguage()),
    placeholderData: keepPreviousData,
  })

  useEffect(() => {
    if (error) console.warn('Catalog translations unavailable, showing service ids', error)
  }, [error])

  return (service) => data?.[service.nameKey] ?? service.id
}
