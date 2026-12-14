import type { RunStatus, StepStatus } from '@area/shared/api/types'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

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

export function StatusBadge({ status }: { status: StepStatus | RunStatus }) {
  const { t } = useTranslation()
  return <Badge variant={VARIANTS[status]}>{t(`status.${status}`)}</Badge>
}
