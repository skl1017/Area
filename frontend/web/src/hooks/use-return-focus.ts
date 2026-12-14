import { useRef } from 'react'

type ReturnFocusHandlers = {
  onOpenAutoFocus: () => void
  onCloseAutoFocus: (event: Event) => void
}

// Radix dialogs give the focus back to their Trigger when they close. A dialog
// opened from state has none, so the focus would fall to <body> (WCAG 2.4.3):
// these handlers, for the dialog's Content, return it to the element focused
// at opening. `onClose` may call `event.preventDefault()` to send it
// elsewhere, when that element is gone.
export function useReturnFocus(onClose?: (event: Event) => void): ReturnFocusHandlers {
  const opener = useRef<HTMLElement | null>(null)

  return {
    onOpenAutoFocus: () => {
      const focused = document.activeElement
      opener.current = focused instanceof HTMLElement ? focused : null
    },
    onCloseAutoFocus: (event) => {
      onClose?.(event)
      if (event.defaultPrevented) return
      event.preventDefault()
      opener.current?.focus()
    },
  }
}
