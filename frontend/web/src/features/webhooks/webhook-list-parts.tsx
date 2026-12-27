import { useTranslation } from 'react-i18next'
import { EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'

export function NoWebhook() {
  const { t } = useTranslation()
  return (
    <EmptyHeader>
      <EmptyTitle>{t('webhooks.empty.title')}</EmptyTitle>
      <EmptyDescription>{t('webhooks.empty.description')}</EmptyDescription>
    </EmptyHeader>
  )
}
