import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  redirect,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppHeader } from '@/components/app-header'
import { LeaveGuard } from '@/features/builder/leave-guard'
import i18n from '@/i18n'
import { isLoggedIn, resetSessionForTests, saveTokens } from '@/lib/session'
import { mockApi, type Recorded, tokenPair } from '@/test/api'

beforeEach(async () => {
  resetSessionForTests()
  await i18n.changeLanguage('en')
})

afterEach(() => {
  onlineManager.setOnline(true)
})

// The header above a page that may hold unsaved changes, and a login page
// that sends logged-in users away, as the app's does.
async function renderHeader({ unsavedChanges }: { unsavedChanges: boolean }) {
  const root = createRootRoute({
    component: () => (
      <>
        <AppHeader />
        <Outlet />
      </>
    ),
  })
  const page = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <LeaveGuard hasChanges={() => unsavedChanges} />,
  })
  const login = createRoute({
    getParentRoute: () => root,
    path: '/login',
    beforeLoad: () => {
      if (isLoggedIn()) throw redirect({ to: '/' })
    },
    component: () => <h1>Log in</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([page, login]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

const LOGOUT = { 'POST /api/v1/auth/logout': () => new Response(null, { status: 204 }) }

// The rail also reads the account (GET /auth/me): only logout calls count here.
function logoutCalls(requests: Recorded[]): Recorded[] {
  return requests.filter((request) => request.path === '/api/v1/auth/logout')
}

describe('log out', () => {
  it('ends the session while offline, and revokes the token once back online', async () => {
    saveTokens(tokenPair())
    const requests = mockApi(LOGOUT)
    const router = await renderHeader({ unsavedChanges: false })
    onlineManager.setOnline(false)

    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(isLoggedIn()).toBe(false)
    expect(localStorage.getItem('area.refreshToken')).toBeNull()
    expect(logoutCalls(requests)).toHaveLength(0)

    onlineManager.setOnline(true)

    await waitFor(() =>
      expect(logoutCalls(requests)).toMatchObject([
        { path: '/api/v1/auth/logout', body: { refreshToken: 'refresh-1' } },
      ]),
    )
  })

  it('asks about unsaved changes first, and staying keeps the session', async () => {
    saveTokens(tokenPair())
    const requests = mockApi(LOGOUT)
    const router = await renderHeader({ unsavedChanges: true })

    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(isLoggedIn()).toBe(true)
    expect(router.state.location.pathname).toBe('/')
    expect(logoutCalls(requests)).toHaveLength(0)

    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: i18n.t('builder.leave.confirm'),
      }),
    )

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(isLoggedIn()).toBe(false)
  })
})
