import { type Language, languages } from '@area/shared/i18n'

function isLanguage(value: string): value is Language {
  return (languages as readonly string[]).includes(value)
}

// The first device language the app speaks, English otherwise.
export function pickLanguage(codes: readonly (string | null)[]): Language {
  return codes.filter((code) => code !== null).find(isLanguage) ?? 'en'
}
