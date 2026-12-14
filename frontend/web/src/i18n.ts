import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import commonEn from '@area/shared/i18n/en.json'
import commonFr from '@area/shared/i18n/fr.json'
import { mergeTranslations } from '@area/shared/i18n/merge'
import ownEn from './locales/en.json'
import ownFr from './locales/fr.json'

// Common keys first, then this client's own (which win on a conflict).
const en = mergeTranslations(commonEn, ownEn)
const fr = mergeTranslations(commonFr, ownFr)

export const languages = ['fr', 'en'] as const
export type Language = (typeof languages)[number]

// Screen readers pick their voice from <html lang> (WCAG 3.1.1).
i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng
})

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { fr: { translation: fr }, en: { translation: en } },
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
