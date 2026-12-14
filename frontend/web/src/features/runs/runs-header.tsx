import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { PageHeader } from '@/components/ui-kit/page-header'

export function RunsHeader({ workflowName }: { workflowName?: string | null }) {
  const { t } = useTranslation()
  if (workflowName === undefined) {
    return <PageHeader title={t('runs.title')} description={t('runs.intro')} />
  }
  return (
    <PageHeader
      title={t('runs.title')}
      description={
        workflowName === null ? undefined : t('runs.workflowIntro', { name: workflowName })
      }
      actions={
        <Button asChild variant="outline">
          <Link to="/runs">{t('runs.all')}</Link>
        </Button>
      }
    />
  )
}

export function RunDetailHeader() {
  const { t } = useTranslation()
  return (
    <PageHeader
      title={t('runs.detail.title')}
      actions={
        <Button asChild variant="outline">
          <Link to="/runs">{t('runs.detail.back')}</Link>
        </Button>
      }
    />
  )
}

export function NoRun() {
  const { t } = useTranslation()
  return (
    <EmptyHeader>
      <EmptyTitle>{t('runs.empty.title')}</EmptyTitle>
      <EmptyDescription>{t('runs.empty.description')}</EmptyDescription>
    </EmptyHeader>
  )
}
