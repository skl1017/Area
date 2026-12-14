import { Spinner } from '@/components/ui/spinner'

// The inline spinner of a button whose mutation is in flight. Decorative:
// the button's own label says what is happening.
export function PendingIcon() {
  return <Spinner data-icon="inline-start" role="none" aria-label={undefined} aria-hidden="true" />
}
