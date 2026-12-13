import type { RouteObject } from 'react-router'
import { AuthGuard } from './components/AuthGuard'
import { Layout } from './components/Layout'
import { HomePage } from './pages/HomePage'
import { ConnectionCallbackPage } from './pages/connections/ConnectionCallbackPage'
import { ConnectionsPage } from './pages/connections/ConnectionsPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { LoginPage } from './pages/auth/LoginPage'
import { RegisterPage } from './pages/auth/RegisterPage'
import { VerifyEmailPage } from './pages/auth/VerifyEmailPage'
import { RunPage } from './pages/runs/RunPage'
import { RunsPage } from './pages/runs/RunsPage'

// Pages that need an account go under a `{ element: <AuthGuard />, children }`
// route (components/AuthGuard.tsx).
export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'register', element: <RegisterPage /> },
      { path: 'verify-email', element: <VerifyEmailPage /> },
      {
        element: <AuthGuard />,
        children: [
          { path: 'connections', element: <ConnectionsPage /> },
          { path: 'connections/callback', element: <ConnectionCallbackPage /> },
          { path: 'runs', element: <RunsPage /> },
          { path: 'runs/:runId', element: <RunPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]
