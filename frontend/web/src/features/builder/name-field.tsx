import { workflowErrorKey } from '@area/shared/i18n'
import { useTranslation } from 'react-i18next'
import { TextField } from '@/components/ui-kit/text-field'
import { useBuilder } from '@/features/builder/builder-context'
import { NAME_INPUT_ID } from '@/features/builder/dom-ids'

const NAME_MAX = 80

export function NameField() {
  const { t } = useTranslation()
  const { form, issues, clientIssues } = useBuilder()
  const nameIssue = (index: typeof issues) => index.ofNode(null).find((i) => i.field === 'name')

  return (
    <form.Field name="name">
      {(field) => {
        const touched = field.state.meta.isTouched || field.state.meta.isBlurred
        const issue = nameIssue(issues) ?? (touched ? nameIssue(clientIssues) : undefined)
        return (
          <TextField
            id={NAME_INPUT_ID}
            name="name"
            label={t('builder.name.label')}
            hint={t('builder.name.hint', { max: NAME_MAX })}
            required
            maxLength={NAME_MAX}
            autoComplete="off"
            value={field.state.value}
            onBlur={field.handleBlur}
            onChange={(event) => field.handleChange(event.target.value)}
            error={issue ? t(workflowErrorKey(issue.code)) : undefined}
          />
        )
      }}
    </form.Field>
  )
}
