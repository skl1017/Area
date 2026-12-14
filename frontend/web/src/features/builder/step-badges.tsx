import type { CatalogNode, RunStatus, StepStatus } from '@area/shared/api/types'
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

const VARIANTS: Record<
  StepStatus | RunStatus,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  pending: 'outline',
  queued: 'outline',
  running: 'secondary',
  succeeded: 'default',
  failed: 'destructive',
  cancelled: 'outline',
  skipped: 'outline',
}

// The state of a step or a run in the test being followed.
export function StatusBadge({ status }: { status: StepStatus | RunStatus }) {
  const { t } = useTranslation()
  return <Badge variant={VARIANTS[status]}>{t(`builder.status.${status}`)}</Badge>
}
