// Makes t('…') keys type-checked against the English resources: the shared
// ones (@area/shared/i18n) merged with the web's (locales/index.ts).
import 'i18next'
import type { WebTranslation } from '@/locales'

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: WebTranslation }
  }
}
