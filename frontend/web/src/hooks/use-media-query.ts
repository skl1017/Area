import { useCallback, useSyncExternalStore } from 'react'

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

// Tailwind's `md` breakpoint (48rem): tables, dialogs and filters switch to
// their desktop form from there.
export const DESKTOP_QUERY = '(min-width: 48rem)'

export function useIsDesktop(): boolean {
  return useMediaQuery(DESKTOP_QUERY)
}
