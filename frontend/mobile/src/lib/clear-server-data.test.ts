import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { expect, it } from 'vitest'
import { clearServerData } from './clear-server-data'
import { mobileKeys } from './mobile-keys'

const OLD = 'http://10.0.2.2'
const NEW = 'https://area.example.com'

// Observes the address like ApiProvider does.
async function setup() {
  const queryClient = new QueryClient()
  const observer = new QueryObserver(queryClient, {
    queryKey: mobileKeys.serverUrl,
    queryFn: async () => OLD,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const seen: (string | undefined)[] = []
  observer.subscribe(({ data }) => seen.push(data))
  await expect.poll(() => seen.at(-1)).toBe(OLD)
  return { queryClient, seen }
}

it('keeps the server address observed, so a new one reaches the app', async () => {
  const { queryClient, seen } = await setup()

  clearServerData(queryClient)
  queryClient.setQueryData(mobileKeys.serverUrl, NEW)

  await expect.poll(() => seen.at(-1)).toBe(NEW)
})

it('removes the data of the previous user', async () => {
  const { queryClient } = await setup()
  queryClient.setQueryData(['workflows'], ['private'])

  clearServerData(queryClient)

  expect(queryClient.getQueryData(['workflows'])).toBeUndefined()
})
