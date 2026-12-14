import type { ClientOptions } from '@area/shared/api/client'

// Every service sits behind the gateway. Empty means same origin: Vite proxies
// in development, nginx proxies in the container.
export const clientOptions: ClientOptions = {
  baseUrl: import.meta.env.VITE_API_URL ?? '',
}
