// The web's strings, one file per feature and language. `common.json` holds
// top-level keys (app, nav, actions…); every other file is mounted under its
// own name (`auth.json` → `auth.*`), so features never collide. The shared
// strings (@area/shared/i18n: errors.*, auth.fields.*, workflowErrors.*) are
// merged underneath.
import {
  type Language,
  mergeTranslations,
  type SharedTranslation,
  sharedTranslations,
} from '@area/shared/i18n'
import enAuth from './en/auth.json'
import enBuilder from './en/builder.json'
import enCommon from './en/common.json'
import enConnections from './en/connections.json'
import enRuns from './en/runs.json'
import enWebhooks from './en/webhooks.json'
import enWorkflows from './en/workflows.json'
import frAuth from './fr/auth.json'
import frBuilder from './fr/builder.json'
import frCommon from './fr/common.json'
import frConnections from './fr/connections.json'
import frRuns from './fr/runs.json'
import frWebhooks from './fr/webhooks.json'
import frWorkflows from './fr/workflows.json'

// English is the reference: French must have exactly the same keys
// (locales.test.ts).
type Common = typeof enCommon
type Features = {
  auth: typeof enAuth
  builder: typeof enBuilder
  connections: typeof enConnections
  runs: typeof enRuns
  webhooks: typeof enWebhooks
  workflows: typeof enWorkflows
}

export type FeatureName = keyof Features

export type WebTranslation = SharedTranslation & Common & Features

export const webLocales: Record<Language, { common: Common } & Features> = {
  fr: {
    common: frCommon,
    auth: frAuth,
    builder: frBuilder,
    connections: frConnections,
    runs: frRuns,
    webhooks: frWebhooks,
    workflows: frWorkflows,
  },
  en: {
    common: enCommon,
    auth: enAuth,
    builder: enBuilder,
    connections: enConnections,
    runs: enRuns,
    webhooks: enWebhooks,
    workflows: enWorkflows,
  },
}

export function translationsFor(language: Language): WebTranslation {
  const { common, ...features } = webLocales[language]
  return mergeTranslations(mergeTranslations(sharedTranslations[language], common), features)
}
