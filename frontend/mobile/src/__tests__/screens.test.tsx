import AsyncStorage from '@react-native-async-storage/async-storage'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Slot } from 'expo-router'
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import HomeScreen from '../app/index'
import ServerScreen from '../app/server'
import { resetServerForTests } from '../session/server'
import { resetSessionForTests } from '../session/tokens'

const about = {
  client: { host: '10.0.2.15' },
  server: {
    current_time: 1797300000,
    services: [
      {
        name: 'github',
        actions: [{ name: 'issue_opened', description: 'An issue is opened' }],
        reactions: [],
      },
    ],
  },
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderRouter(
    {
      _layout: () => (
        <QueryClientProvider client={queryClient}>
          <Slot />
        </QueryClientProvider>
      ),
      index: HomeScreen,
      server: ServerScreen,
    },
    { initialUrl: '/' },
  )
}

const fetchMock = jest.fn<Promise<Response>, [Request]>()

beforeEach(async () => {
  resetServerForTests()
  resetSessionForTests()
  await AsyncStorage.clear()
  fetchMock.mockReset()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

it('asks for a server when none is saved', async () => {
  await renderApp()
  expect(screen).toHavePathname('/server')
  expect(screen.getByLabelText('Adresse du serveur')).toBeTruthy()
})

it('saves a server that answers /about.json and lists its services', async () => {
  fetchMock.mockImplementation(async () => json(about))
  await renderApp()

  await fireEvent.changeText(screen.getByLabelText('Adresse du serveur'), 'http://192.168.1.10/')
  await fireEvent.press(screen.getByRole('button', { name: 'Se connecter au serveur' }))

  await waitFor(() => expect(screen).toHavePathname('/'))
  expect(await screen.findByText('github : 1 action(s), 0 réaction(s)')).toBeTruthy()
  expect(fetchMock.mock.calls[0][0].url).toBe('http://192.168.1.10/about.json')
  expect(await AsyncStorage.getItem('area.serverUrl')).toBe('http://192.168.1.10')
})

it('keeps the user on the form when the address is invalid or unreachable', async () => {
  fetchMock.mockRejectedValue(new TypeError('Network request failed'))
  await renderApp()
  const field = screen.getByLabelText('Adresse du serveur')

  await fireEvent.changeText(field, 'localhost')
  await fireEvent.press(screen.getByRole('button', { name: 'Se connecter au serveur' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/Adresse invalide/)
  expect(fetchMock).not.toHaveBeenCalled()

  await fireEvent.changeText(field, 'http://10.0.2.2')
  await fireEvent.press(screen.getByRole('button', { name: 'Se connecter au serveur' }))
  expect(await screen.findByText('Aucun serveur AREA ne répond à cette adresse.')).toBeTruthy()
  expect(screen).toHavePathname('/server')
  expect(await AsyncStorage.getItem('area.serverUrl')).toBeNull()
})
