// The mobile side of the shared session (@area/shared/session): the refresh
// token goes to expo-secure-store (Android Keystore), never to plain storage.
import { createRefresh } from '@area/shared/api/auth'
import { createSession } from '@area/shared/session'
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store'
import { clientOptions } from '@/api/options'

export const session = createSession(
  {
    getItem: (key) => getItemAsync(key),
    setItem: (key, value) => setItemAsync(key, value),
    removeItem: (key) => deleteItemAsync(key),
  },
  createRefresh(clientOptions),
)
