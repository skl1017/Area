import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui-kit/page-header'

export function NotFoundPage() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-start gap-8 py-10">
      <PageHeader size="hero" title={t('notFound.title')} description={t('notFound.text')} />
      <Button asChild size="lg">
        <Link to="/">{t('notFound.back')}</Link>
      </Button>
    </div>
  )
}
