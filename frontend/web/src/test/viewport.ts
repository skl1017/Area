import { DESKTOP_QUERY } from '@/hooks/use-media-query'

// jsdom has no matchMedia. Tests run on a desktop viewport unless they call
// setMobileViewport() (reset after each test by setup.ts).
let desktop = true

export function setMobileViewport(): void {
  desktop = false
}

export function resetViewport(): void {
  desktop = true
}

export function matchMedia(query: string): MediaQueryList {
  const matches = query === DESKTOP_QUERY ? desktop : false
  return {
    matches,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }
}
