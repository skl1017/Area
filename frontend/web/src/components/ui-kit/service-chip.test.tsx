import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ServiceChip } from '@/components/ui-kit/service-chip'

describe('ServiceChip', () => {
  it('renders the GitHub brand mark from simple-icons', () => {
    const { container } = render(<ServiceChip serviceId="github" name="GitHub" />)
    expect(container.querySelector('svg')).toBeTruthy()
    expect(container).not.toHaveTextContent('GH')
  })

  it('falls back to a monogram when the service has no brand icon', () => {
    const { container } = render(<ServiceChip serviceId="acme" name="Acme Cloud" />)
    expect(container.querySelector('svg')).toBeNull()
    expect(container).toHaveTextContent('AC')
  })

  it('keeps the webhook glyph', () => {
    const { container } = render(<ServiceChip serviceId="webhook" name="Webhooks" />)
    expect(container.querySelector('svg')).toBeTruthy()
    expect(container).not.toHaveTextContent('WE')
  })
})
