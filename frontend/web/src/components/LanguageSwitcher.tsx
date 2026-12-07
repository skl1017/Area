import { useTranslation } from 'react-i18next'
import { languages, type Language } from '../i18n'

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation()
  const current = (i18n.resolvedLanguage ?? 'en') as Language

  return (
    <label className="flex items-center gap-2">
      {t('language.label')}
      <select
        className="rounded border border-border px-2 py-1"
        value={current}
        onChange={(e) => void i18n.changeLanguage(e.target.value)}
      >
        {languages.map((lng) => (
          // Each language is named in itself, so it is readable whatever the current one.
          <option key={lng} value={lng} lang={lng}>
            {t(`language.${lng}`)}
          </option>
        ))}
      </select>
    </label>
  )
}
