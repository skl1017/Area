import { createFileRoute, redirect } from '@tanstack/react-router'
import { RegisterForm } from '@/features/auth/register-form'

export const Route = createFileRoute('/register')({
  beforeLoad: async ({ context: { session } }) => {
    await session.ready
    if (session.isLoggedIn()) throw redirect({ to: '/', replace: true })
  },
  component: RegisterForm,
})
