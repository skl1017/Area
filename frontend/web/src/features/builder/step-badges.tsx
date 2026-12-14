import type { CatalogNode } from '@area/shared/api/types'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

export function KindLabel({ kind }: { kind: CatalogNode['kind'] }) {
  const { t } = useTranslation()
  return <Badge variant="secondary">{t(`builder.kind.${kind}`)}</Badge>
}

// The number of problems of a step, read with its name.
export function IssueBadge({ count }: { count: number }) {
  const { t } = useTranslation()
  if (count === 0) return null
  return <Badge variant="destructive">{t('builder.issues.count', { count })}</Badge>
}
