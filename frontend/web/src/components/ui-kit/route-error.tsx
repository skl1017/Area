import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { PageHeader } from '@/components/ui-kit/page-header'
import { apiErrorMessage } from '@/lib/api-error'

type RouteErrorProps = {
  // The page's own title: the page keeps its frame when its loader fails.
  title: string
  error: unknown
}

// A route's `errorComponent`: what failed, and a way to try again.
export function RouteError({ title, error }: RouteErrorProps) {
  const { t } = useTranslation()
  const router = useRouter()

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={title} />
      <FormAlert message={apiErrorMessage(t, error)} />
      <div>
        <Button variant="outline" onClick={() => void router.invalidate()}>
          {t('actions.retry')}
        </Button>
      </div>
    </div>
  )
}
