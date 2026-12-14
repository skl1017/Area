import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthLayout } from '@/components/ui-kit/auth-layout'
import { RegisterForm } from '@/features/auth/register-form'

export const Route = createFileRoute('/register')({
  beforeLoad: async ({ context: { session } }) => {
    await session.ready
    if (session.isLoggedIn()) throw redirect({ to: '/', replace: true })
  },
  component: RegisterPage,
})

function RegisterPage() {
  return (
    <AuthLayout>
      <RegisterForm />
    </AuthLayout>
  )
}
