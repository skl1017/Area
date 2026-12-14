import { createFileRoute, redirect } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AuthLayout } from '@/components/ui-kit/auth-layout'
import { PageHeader } from '@/components/ui-kit/page-header'
import { LoginForm } from '@/features/auth/login-form'
import { safeNext } from '@/lib/safe-next'
import { optionalString, type SearchParams } from '@/lib/search'

export const Route = createFileRoute('/login')({
  // `next`: the page that sent the user here (see _authenticated.tsx).
  validateSearch: (search: SearchParams): { next?: string } => ({
    next: optionalString(search.next),
  }),
  beforeLoad: async ({ context: { session }, search }) => {
    await session.ready
    if (session.isLoggedIn()) throw redirect({ href: safeNext(search.next), replace: true })
  },
  component: LoginPage,
})

function LoginPage() {
  const { t } = useTranslation()
  const { next } = Route.useSearch()
  return (
    <AuthLayout>
      <div className="flex flex-col gap-8">
        <PageHeader title={t('auth.login.title')} />
        <LoginForm next={safeNext(next)} />
      </div>
    </AuthLayout>
  )
}
