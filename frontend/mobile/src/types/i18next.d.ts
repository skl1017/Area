// Makes t('…') keys type-checked against the English resources: the shared
// ones (@area/shared/i18n) merged with the mobile's.
import type { SharedTranslation } from '@area/shared/i18n'
import 'i18next'
import type en from '@/locales/en.json'

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: SharedTranslation & typeof en }
  }
}
