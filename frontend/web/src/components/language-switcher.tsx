import { cn } from 'cn'
import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { currentLanguage, languages } from '@/i18n'

// A native select: every browser and screen reader knows how to use it.
// `compact`: the label is read by screen readers only (small public bar).
export function LanguageSwitcher({
  className,
  compact = false,
}: {
  className?: string
  compact?: boolean
}) {
  const { t, i18n } = useTranslation()

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <Label htmlFor="language" className={cn(compact && 'sr-only')}>
        {t('language.label')}
      </Label>
      <NativeSelect
        id="language"
        value={currentLanguage()}
        onChange={(event) => void i18n.changeLanguage(event.target.value)}
      >
        {languages.map((language) => (
          // Each language is named in itself, so it is readable whatever the current one.
          <NativeSelectOption key={language} value={language} lang={language}>
            {t(`language.${language}`)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  )
}
