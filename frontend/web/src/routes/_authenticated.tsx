import { createFileRoute, redirect } from '@tanstack/react-router'

// Parent of every page that needs an account (no URL segment): logged-out
// users go to the login page, which brings them back here afterwards.
export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ context: { session }, location }) => {
    await session.ready
    if (!session.isLoggedIn()) {
      throw redirect({ to: '/login', search: { next: location.href }, replace: true })
    }
  },
})
