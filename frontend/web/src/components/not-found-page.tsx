import { useTranslation } from 'react-i18next'
import { PageHeader } from '@/components/ui-kit/page-header'
import { TextLink } from '@/components/ui-kit/text-link'

export function NotFoundPage() {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader title={t('notFound.title')} />
      <TextLink to="/">{t('notFound.back')}</TextLink>
    </>
  )
}
