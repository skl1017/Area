import { createFileRoute } from '@tanstack/react-router'
import type { OidcCallbackSearch } from '@/api/auth'
import { AuthLayout } from '@/components/ui-kit/auth-layout'
import { OidcCallback } from '@/features/auth/oidc-callback'
import { optionalString, type SearchParams } from '@/lib/search'

// Where auth-service sends the browser back after a Google login
// (`?code=…&state=…` or `?error=…&state=…`).
export const Route = createFileRoute('/auth/callback')({
  validateSearch: (search: SearchParams): OidcCallbackSearch => ({
    code: optionalString(search.code),
    state: optionalString(search.state),
    error: optionalString(search.error),
  }),
  component: OidcCallbackPage,
})

function OidcCallbackPage() {
  return (
    <AuthLayout>
      <OidcCallback {...Route.useSearch()} />
    </AuthLayout>
  )
}
