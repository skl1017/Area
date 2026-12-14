import { isApiError } from '@area/shared/api/problem'
import type { RunSummary } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { workflowQuery } from '@/api/workflows'
import { DateTime } from '@/components/ui-kit/date-time'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { RunsHeader } from '@/features/runs/runs-header'
import type { Language } from '@/i18n'

export function useWorkflowName(workflowId: string): string | null {
  const { t } = useTranslation()
  const workflow = useQuery(workflowQuery(workflowId))
  if (workflow.isPending) return null
  if (workflow.data) return workflow.data.name
  return isApiError(workflow.error) && workflow.error.status === 404
    ? t('runs.deletedWorkflow')
    : workflowId
}

export function WorkflowName({ workflowId }: { workflowId: string }) {
  const name = useWorkflowName(workflowId)
  return name === null ? <TextSkeleton lines={1} /> : name
}

export function RunLink({ run, language }: { run: RunSummary; language: Language }) {
  return (
    <Link
      to="/runs/$runId"
      params={{ runId: run.id }}
      className="font-medium underline underline-offset-4"
    >
      <DateTime date={run.createdAt} language={language} />
    </Link>
  )
}

export function Duration({ ms }: { ms: number | null }) {
  const { t } = useTranslation()
  return ms === null ? '—' : t('runs.duration', { ms })
}

export function ModeLabel({ mode }: { mode: RunSummary['mode'] }) {
  const { t } = useTranslation()
  return t(`runs.mode.${mode}`)
}

export function WorkflowRunsHeader({ workflowId }: { workflowId: string }) {
  return <RunsHeader workflowName={useWorkflowName(workflowId)} />
}
