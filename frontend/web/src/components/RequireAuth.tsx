import { Navigate, Outlet, useLocation } from 'react-router'
import { useIsLoggedIn } from '../auth/useSession'

// Parent route of every page that needs an account: logged-out users go to
// the login page, which brings them back here afterwards.
export function RequireAuth() {
  const loggedIn = useIsLoggedIn()
  const location = useLocation()

  if (!loggedIn) {
    const next = location.pathname + location.search
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  }
  return <Outlet />
}
