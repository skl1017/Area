import { type Language, languages } from '@area/shared/i18n'
import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import { translationsFor } from '@/locales'

export { type Language, languages } from '@area/shared/i18n'

// The language of the page, among the supported ones.
export function currentLanguage(): Language {
  return languages.find((language) => language === i18n.resolvedLanguage) ?? 'en'
}

// Screen readers pick their voice from <html lang> (WCAG 3.1.1).
i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng
})

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      fr: { translation: translationsFor('fr') },
      en: { translation: translationsFor('en') },
    },
    supportedLngs: languages,
    fallbackLng: 'en',
    nonExplicitSupportedLngs: true,
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'area.lang',
      caches: ['localStorage'],
    },
    interpolation: { escapeValue: false },
  })

export default i18n
