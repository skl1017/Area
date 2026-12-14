import { languages, mergeTranslations, sharedTranslations } from '@area/shared/i18n'
import { getLocales } from 'expo-localization'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { pickLanguage } from '@/lib/language'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'

export const language = pickLanguage(getLocales().map((locale) => locale.languageCode))

// The strings shared with the web client (errors, form fields), then the
// mobile's own.
const translations = {
  fr: mergeTranslations(sharedTranslations.fr, fr),
  en: mergeTranslations(sharedTranslations.en, en),
}

i18n
  .use(initReactI18next)
  .init({
    lng: language,
    fallbackLng: 'en',
    supportedLngs: languages,
    resources: { fr: { translation: translations.fr }, en: { translation: translations.en } },
    interpolation: { escapeValue: false },
  })
  .catch((error: unknown) => {
    console.error('i18n initialisation failed', error)
  })

export default i18n
