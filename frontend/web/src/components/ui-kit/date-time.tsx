import type { Language } from '@/i18n'

export function DateTime({ date, language }: { date: string; language: Language }) {
  const format = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
  return <time dateTime={date}>{format.format(new Date(date))}</time>
}
