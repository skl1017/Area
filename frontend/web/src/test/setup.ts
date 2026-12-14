import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { afterEach, vi } from 'vitest'
import '@/i18n'
import { matchMedia, resetViewport } from '@/test/viewport'

window.matchMedia = matchMedia
// Animations jump to their end: tests read the settled screen.
MotionGlobalConfig.skipAnimations = true
// jsdom does not implement scrolling; the router restores scroll positions.
window.scrollTo = () => {}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
  resetViewport()
})
