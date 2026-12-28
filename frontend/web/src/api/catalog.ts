// The catalog of services and nodes (workflow-service), bound to the web
// clients. Clients never hard-code a service: lists come from here.
import { catalogQueryOptions, catalogTranslationsQueryOptions } from '@area/shared/api/catalog'
import type { Locale } from '@area/shared/api/types'
import { api } from '@/api/client'

export {
  type CatalogEntry,
  connectableServices,
  indexCatalog,
  supportedServices,
  thirdPartyServices,
} from '@area/shared/api/catalog'

export function catalogQuery() {
  return catalogQueryOptions(api)
}

// Labels of `nameKey`, `descriptionKey` and `labelKey` in one language.
export function catalogTranslationsQuery(locale: Locale) {
  return catalogTranslationsQueryOptions(api, locale)
}
