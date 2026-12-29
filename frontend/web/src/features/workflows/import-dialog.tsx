import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogQuery, indexCatalog } from '@/api/catalog'
import { connectionsQuery } from '@/api/connections'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { ResponsiveModal } from '@/components/ui-kit/responsive-modal'
import { TextLink } from '@/components/ui-kit/text-link'
import { useImportWorkflow } from '@/features/workflows/mutations'
import { serviceRequirements, templateNodeTypes } from '@/features/workflows/template-file'
import { useCatalogLabels } from '@/hooks/use-catalog-labels'
import { importErrorMessage } from '@/lib/api-error'

type ImportDialogProps = {
  open: boolean
  onClose: () => void
}

export function ImportDialog({ open, onClose }: ImportDialogProps) {
  // A new key on each opening starts from an empty form.
  const [opening, setOpening] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setOpening(opening + 1)
  }
  return <ImportForm key={opening} open={open} onClose={onClose} />
}

function ImportForm({ open, onClose }: ImportDialogProps) {
  const { t } = useTranslation()
  const label = useCatalogLabels()
  const catalog = useQuery({ ...catalogQuery(), enabled: open })
  const connections = useQuery({ ...connectionsQuery(), enabled: open })
  const importWorkflow = useImportWorkflow()
  const [template, setTemplate] = useState<{ file: File; types: string[] }>()
  // The connection picked for each service; the first usable one otherwise.
  const [picked, setPicked] = useState<Record<string, string>>({})

  const loading = catalog.isPending || connections.isPending
  const loadError = catalog.error ?? connections.error
  const requirements =
    template && catalog.data && connections.data
      ? serviceRequirements(template.types, indexCatalog(catalog.data), connections.data.items)
      : []
  const chosen = Object.fromEntries(
    requirements.flatMap(({ service, usable }) => {
      const id = picked[service.id] ?? usable[0]?.id
      return id ? [[service.id, id]] : []
    }),
  )
  const missing = requirements.some(({ usable }) => usable.length === 0)
  const error = loadError ?? importWorkflow.error

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t('workflows.import.title')}
      description={t('workflows.import.description')}
      footer={
        <Button
          disabled={!template || loading || missing || importWorkflow.isPending}
          onClick={() => {
            if (!template) return
            importWorkflow.mutate(
              { file: template.file, connections: chosen },
              { onSuccess: onClose },
            )
          }}
        >
          {importWorkflow.isPending && <PendingIcon />}
          {t('workflows.import.confirm')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="import-file">{t('workflows.import.file')}</FieldLabel>
          <Input
            id="import-file"
            type="file"
            accept=".json,application/json"
            onChange={async (event) => {
              const file = event.target.files?.[0]
              importWorkflow.reset()
              setPicked({})
              setTemplate(file && { file, types: templateNodeTypes(await file.text()) })
            }}
          />
        </Field>
        {requirements.map(({ service, usable }) => {
          const name = label(service.nameKey, service.id)
          const id = `import-connection-${service.id}`
          return (
            <Field key={service.id} data-invalid={usable.length === 0 || undefined}>
              <FieldLabel htmlFor={id}>
                {t('workflows.import.account', { service: name })}
              </FieldLabel>
              {usable.length > 0 ? (
                <NativeSelect
                  id={id}
                  className="w-full"
                  value={chosen[service.id]}
                  onChange={(event) =>
                    setPicked((current) => ({ ...current, [service.id]: event.target.value }))
                  }
                >
                  {usable.map((connection) => (
                    <NativeSelectOption key={connection.id} value={connection.id}>
                      {connection.accountLabel}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : (
                <FieldDescription id={id}>
                  {t('workflows.import.missing', { service: name })}{' '}
                  <TextLink to="/connections">{t('builder.connection.manage')}</TextLink>
                </FieldDescription>
              )}
            </Field>
          )
        })}
        <FormAlert message={error ? importErrorMessage(t, error) : undefined} />
      </div>
    </ResponsiveModal>
  )
}
