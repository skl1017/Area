import type { ClientOptions } from '@area/shared/api/client'
import { resolveApiUrl } from '@/lib/config'

// EXPO_PUBLIC_* values are inlined in the bundle: never a secret here.
export const clientOptions: ClientOptions = {
  baseUrl: resolveApiUrl(process.env.EXPO_PUBLIC_API_URL),
}
