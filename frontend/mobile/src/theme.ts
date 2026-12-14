// Design tokens: every color, size and spacing used by the app comes from here.
// Text colors keep a contrast of at least 4.5:1 on `background` (WCAG AA).
export const colors = {
  background: '#ffffff',
  text: '#111827',
  muted: '#4b5563',
  border: '#6b7280',
  primary: '#1d4ed8',
  onPrimary: '#ffffff',
  danger: '#b91c1c',
} as const

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const

export const radius = { md: 6 } as const

export const fontSize = { small: 14, body: 16, title: 24 } as const

// Minimum size of anything the user can touch (Android guideline: 48 dp).
export const touchTarget = 48
