import type { CatalogEntry } from '@area/shared/api/catalog'
import type { Connection } from '@area/shared/api/types'
import { workflowErrorKey } from '@area/shared/i18n'
import { connectionsFor, missingScopes } from '@area/shared/workflow'
import { useTranslation } from 'react-i18next'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { TriggerSkeleton } from '@/components/ui-kit/skeletons'
import { TextLink } from '@/components/ui-kit/text-link'
import { useBuilder } from '@/features/builder/builder-context'
import { connectionInputId } from '@/features/builder/dom-ids'

// Codes after which the user has to go and connect the account again.
const RECONNECT: readonly string[] = [
  'CONNECTION_MISSING_SCOPES',
  'CONNECTION_NOT_FOUND',
  'CONNECTION_WRONG_SERVICE',
  'CONNECTION_REQUIRED',
]

type ConnectionFieldProps = {
  nodeId: string
  nodeIndex: number
  entry: CatalogEntry
}

// The account a step acts with, among the user's connections to the service
// it requires. Missing scopes and paused accounts are said, with the way to
// fix them: the connections page.
export function ConnectionField({ nodeId, nodeIndex, entry }: ConnectionFieldProps) {
  const { t } = useTranslation()
  const { form, label, connections, issues, clientIssues, dismissServerIssues } = useBuilder()
  const id = connectionInputId(nodeId)
  const service = label(entry.service.nameKey, entry.service.id)

  function optionLabel(connection: Connection): string {
    if (connection.status === 'paused_auth') {
      return t('builder.connection.paused', { account: connection.accountLabel })
    }
    if (missingScopes(entry.node, connection).length > 0) {
      return t('builder.connection.missingScopes', { account: connection.accountLabel })
    }
    return connection.accountLabel
  }

  return (
    <form.Field name={`nodes[${nodeIndex}].connectionId`}>
      {(field) => {
        if (!connections) {
          return (
            <Field>
              <FieldLabel htmlFor={id}>{t('builder.connection.label')}</FieldLabel>
              <TriggerSkeleton />
            </Field>
          )
        }
        const options = connectionsFor(entry.node, connections)
        const touched = field.state.meta.isTouched || field.state.meta.isBlurred
        const issue =
          issues.ofField(nodeId, 'connectionId') ??
          (touched ? clientIssues.ofField(nodeId, 'connectionId') : undefined)
        const selected = options.find((connection) => connection.id === field.state.value)
        const error = issue ? t(workflowErrorKey(issue.code)) : undefined
        const warning =
          !error && selected?.status === 'paused_auth'
            ? t('builder.connection.pausedHint')
            : undefined
        const hintId = `${id}-hint`
        const errorId = `${id}-error`
        const needsConnections =
          options.length === 0 || (issue && RECONNECT.includes(issue.code)) || warning

        return (
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={id}>{t('builder.connection.label')}</FieldLabel>
            {options.length > 0 && (
              <NativeSelect
                id={id}
                className="w-full"
                aria-invalid={error ? true : undefined}
                aria-describedby={[hintId, error && errorId].filter(Boolean).join(' ')}
                aria-required
                value={field.state.value ?? ''}
                onBlur={field.handleBlur}
                onChange={(event) => {
                  field.handleChange(event.target.value === '' ? undefined : event.target.value)
                  dismissServerIssues(nodeId, 'connectionId')
                }}
              >
                <NativeSelectOption value="">{t('builder.fields.choose')}</NativeSelectOption>
                {options.map((connection) => (
                  <NativeSelectOption key={connection.id} value={connection.id}>
                    {optionLabel(connection)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
            <FieldDescription id={hintId}>
              {options.length === 0
                ? t('builder.connection.none', { service })
                : (warning ?? t('builder.connection.hint', { service }))}
              {needsConnections && (
                <>
                  {' '}
                  <TextLink to="/connections">{t('builder.connection.manage')}</TextLink>
                </>
              )}
            </FieldDescription>
            {error && (
              <FieldError id={errorId} role="none">
                {error}
              </FieldError>
            )}
          </Field>
        )
      }}
    </form.Field>
  )
}
