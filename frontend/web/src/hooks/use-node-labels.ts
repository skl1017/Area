// Node names come from the catalog and its translations. Rows read them
// through this hook rather than through the columns: rebuilding the columns
// when the catalog arrives would remount every cell and lose its state.
import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogQuery, catalogTranslationsQuery, indexCatalog } from '@/api/catalog'
import { currentLanguage } from '@/i18n'

function useCatalogNames() {
  // Subscribes to language changes, which select the translations.
  useTranslation()
  const catalog = useQuery(catalogQuery())
  const translations = useQuery(catalogTranslationsQuery(currentLanguage()))
  return { catalog, translations }
}

// The label of a node type, or null while the catalog is loading. A type the
// catalog does not cover (unavailable, node removed since) is returned as is.
export function useNodeLabel(type: string): string | null {
  const { catalog, translations } = useCatalogNames()
  if (catalog.isPending || translations.isPending) return null
  const nameKey = catalog.data && indexCatalog(catalog.data).get(type)?.node.nameKey
  return (nameKey && translations.data?.[nameKey]) || type
}

// The service of a node type, named in the language of the page, or null
// while the catalog is loading. Unknown types fall back to their prefix.
export function useNodeService(type: string): { id: string; name: string } | null {
  const { catalog, translations } = useCatalogNames()
  if (catalog.isPending || translations.isPending) return null
  const service = catalog.data && indexCatalog(catalog.data).get(type)?.service
  const id = service?.id ?? type.split('.')[0] ?? type
  const name = (service && translations.data?.[service.nameKey]) || id
  return { id, name }
}

// Called once by the page, so a failure is logged once and not once per row.
export function useNodeLabelsErrorLog(): void {
  const { catalog, translations } = useCatalogNames()
  const error = catalog.error ?? translations.error
  useEffect(() => {
    if (error) console.error('Failed to load the node names', error)
  }, [error])
}
