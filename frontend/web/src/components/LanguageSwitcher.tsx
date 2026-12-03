import { useTranslation } from 'react-i18next'
import { languages, type Language } from '../i18n'

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation()
  const current = (i18n.resolvedLanguage ?? 'en') as Language

  return (
    <label className="language-switcher">
      {t('language.label')}
      <select value={current} onChange={(e) => void i18n.changeLanguage(e.target.value)}>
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
