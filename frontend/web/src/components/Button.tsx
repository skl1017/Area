import type { ComponentProps } from 'react'

const VARIANTS = {
  primary: 'rounded border border-primary bg-primary px-4 py-2 text-on-primary',
  secondary: 'rounded border border-current px-4 py-2',
  link: 'underline',
} as const

type Props = ComponentProps<'button'> & { variant?: keyof typeof VARIANTS }

export function Button({ variant = 'secondary', className, ...button }: Props) {
  return (
    <button
      type="button"
      className={`cursor-pointer disabled:cursor-progress disabled:opacity-70 ${VARIANTS[variant]} ${className ?? ''}`}
      {...button}
    />
  )
}
