import type { SessionStorage } from '@area/shared/session'
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store'

// Encrypted storage (Android Keystore) for the refresh token and the login in
// progress: neither ever goes to plain storage.
export const secureStorage: SessionStorage = {
  getItem: (key) => getItemAsync(key),
  setItem: (key, value) => setItemAsync(key, value),
  removeItem: (key) => deleteItemAsync(key),
}
