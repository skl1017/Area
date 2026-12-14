import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AuthLayout } from '@/components/ui-kit/auth-layout'
import { PageHeader } from '@/components/ui-kit/page-header'
import { VerifyEmail } from '@/features/auth/verify-email'
import { optionalString, type SearchParams } from '@/lib/search'

// Target of the link in the confirmation e-mail: /verify-email?token=…
export const Route = createFileRoute('/verify-email')({
  validateSearch: (search: SearchParams): { token?: string } => ({
    token: optionalString(search.token),
  }),
  component: VerifyEmailPage,
})

function VerifyEmailPage() {
  const { t } = useTranslation()
  const { token } = Route.useSearch()
  return (
    <AuthLayout>
      <div className="flex flex-col gap-6">
        <PageHeader title={t('auth.verify.title')} />
        <VerifyEmail token={token} />
      </div>
    </AuthLayout>
  )
}
