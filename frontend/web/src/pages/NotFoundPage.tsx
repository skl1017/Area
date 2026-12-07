import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

export function NotFoundPage() {
  const { t } = useTranslation()

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">{t('notFound.title')}</h1>
      <Link to="/" className="underline">
        {t('notFound.back')}
      </Link>
    </div>
  )
}
