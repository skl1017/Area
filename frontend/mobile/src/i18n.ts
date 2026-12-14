import { getLocales } from 'expo-localization'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import fr from './locales/fr.json'

export const languages = ['fr', 'en'] as const
export type Language = (typeof languages)[number]

function deviceLanguage(): Language {
  const code = getLocales()[0]?.languageCode
  return languages.find((language) => language === code) ?? 'en'
}

void i18n.use(initReactI18next).init({
  resources: { fr: { translation: fr }, en: { translation: en } },
  lng: deviceLanguage(),
  supportedLngs: languages,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
})

export default i18n
