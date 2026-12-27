import { PlusIcon } from 'lucide-react'
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui-kit/page-header'

export function CreateWebhookButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button type="button" variant="action" size="lg" onClick={onClick}>
      <PlusIcon data-icon="inline-start" aria-hidden="true" />
      {t('webhooks.create')}
    </Button>
  )
}

export function WebhooksHeader({
  ref,
  onCreate,
}: {
  ref?: Ref<HTMLHeadingElement>
  onCreate: () => void
}) {
  const { t } = useTranslation()
  return (
    <PageHeader
      ref={ref}
      title={t('webhooks.title')}
      description={t('webhooks.intro')}
      actions={<CreateWebhookButton onClick={onCreate} />}
    />
  )
}
