import { useTranslation } from 'react-i18next'
import type { RunStatus, StepStatus } from '../../api/runs'

// A status is always written out: color only repeats it.
export function StatusLabel({ status }: { status: RunStatus | StepStatus }) {
  const { t } = useTranslation()
  return (
    <span className={status === 'failed' ? 'font-bold text-danger' : 'font-bold'}>
      {t(`runs.status.${status}`)}
    </span>
  )
}
