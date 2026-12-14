import type { CatalogNode } from '@area/shared/api/types'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

// Each kind keeps one colour everywhere: sun for what starts a workflow, leaf
// for the condition, sprout for what it does.
const KIND_VARIANT = {
  trigger: 'running',
  condition: 'secondary',
  reaction: 'success',
} as const satisfies Record<CatalogNode['kind'], 'running' | 'secondary' | 'success'>

export function KindLabel({ kind }: { kind: CatalogNode['kind'] }) {
  const { t } = useTranslation()
  return <Badge variant={KIND_VARIANT[kind]}>{t(`builder.kind.${kind}`)}</Badge>
}

// The number of problems of a step, read with its name.
export function IssueBadge({ count }: { count: number }) {
  const { t } = useTranslation()
  if (count === 0) return null
  return <Badge variant="destructive">{t('builder.issues.count', { count })}</Badge>
}
