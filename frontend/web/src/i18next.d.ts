// Makes t('…') keys type-checked against the English resources (common + own).
import 'i18next'
import type commonEn from '@area/shared/i18n/en.json'
import type en from './locales/en.json'

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof commonEn & typeof en }
  }
}
