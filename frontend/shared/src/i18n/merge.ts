// Translations common to both clients (`./en.json`, `./fr.json`: API errors and
// form fields) are merged with each client's own resources.
type Tree = { [key: string]: string | Tree }

export function mergeTranslations<Common extends Tree, Own extends Tree>(
  common: Common,
  own: Own,
): Common & Own {
  const merged: Tree = { ...common }
  for (const [key, value] of Object.entries(own)) {
    const base = merged[key]
    merged[key] =
      typeof value === 'object' && typeof base === 'object' ? mergeTranslations(base, value) : value
  }
  return merged as Common & Own
}
