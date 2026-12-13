import { useTranslation } from 'react-i18next'

// Dates and durations in the language of the interface.
export function useFormat() {
  const { i18n } = useTranslation()
  const dateTime = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'short',
    timeStyle: 'medium',
  })
  const seconds = new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 1,
  })
  return {
    date: (iso: string | null) => (iso ? dateTime.format(new Date(iso)) : '—'),
    duration: (ms: number | null) => (ms === null ? '—' : seconds.format(ms / 1000)),
  }
}
