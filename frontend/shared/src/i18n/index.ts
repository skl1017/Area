// Strings every client needs: API errors (`errors.<code>`), auth form fields
// (`auth.fields.*`) and workflow issues (`workflowErrors.<code>`). Each client
// merges them with its own resources.
import en from './en.json'
import fr from './fr.json'

export const languages = ['fr', 'en'] as const
export type Language = (typeof languages)[number]

export type SharedTranslation = typeof en

export const sharedTranslations: Record<Language, SharedTranslation> = { fr, en }

export type Translations = { [key: string]: string | Translations }

function isTranslations(value: unknown): value is Translations {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Deep merge of two translation trees; `extra` wins on a conflicting string.
export function mergeTranslations<Base extends Translations, Extra extends Translations>(
  base: Base,
  extra: Extra,
): Base & Extra {
  const merged: Translations = { ...base }
  for (const [key, value] of Object.entries(extra)) {
    const current = merged[key]
    merged[key] =
      isTranslations(current) && isTranslations(value) ? mergeTranslations(current, value) : value
  }
  return merged as Base & Extra
}

type WorkflowErrorCode = keyof SharedTranslation['workflowErrors']

export type WorkflowErrorKey = `workflowErrors.${WorkflowErrorCode}`

function isWorkflowErrorCode(code: string): code is WorkflowErrorCode {
  return Object.hasOwn(en.workflowErrors, code)
}

// i18n key of a workflow issue code (client check or 422 error), falling back
// to `workflowErrors.UNKNOWN`.
export function workflowErrorKey(code: string): WorkflowErrorKey {
  return isWorkflowErrorCode(code) ? `workflowErrors.${code}` : 'workflowErrors.UNKNOWN'
}
