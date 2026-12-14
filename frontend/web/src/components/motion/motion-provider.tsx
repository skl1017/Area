import { LazyMotion, MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'

const loadFeatures = () => import('@/components/motion/features').then((module) => module.default)

// One spring for every layout move of the app: quick, settled, no bounce.
export const SETTLE = { type: 'spring', stiffness: 520, damping: 44, mass: 0.9 } as const

// Every `m.*` component of the app lives under this provider. Reduced motion
// (the system setting) drops transforms and layout moves, keeps the fades.
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={SETTLE}>
      <LazyMotion features={loadFeatures} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  )
}
