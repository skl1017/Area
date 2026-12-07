import type { RouteObject } from 'react-router'
import { AuthGuard } from './components/AuthGuard'
import { Layout } from './components/Layout'
import { HomePage } from './pages/HomePage'
import { NotFoundPage } from './pages/NotFoundPage'
import { LoginPage } from './pages/auth/LoginPage'
import { RegisterPage } from './pages/auth/RegisterPage'
import { VerifyEmailPage } from './pages/auth/VerifyEmailPage'
import { ConnectionsCallbackPage } from './pages/connections/ConnectionsCallbackPage'
import { ConnectionsPage } from './pages/connections/ConnectionsPage'

// Pages that need an account go under the AuthGuard route.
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
          { path: 'connections/callback', element: <ConnectionsCallbackPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]
