import { isApiError, isWebhookInUseError, webhookInUseWorkflowIds } from '@area/shared/api/problem'
import type { Webhook } from '@area/shared/api/types'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui-kit/confirm-dialog'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { ResponsiveModal } from '@/components/ui-kit/responsive-modal'
import { useDeleteWebhook, useRotateWebhookToken } from '@/features/webhooks/mutations'
import { WebhookDetail, WebhookInUseList } from '@/features/webhooks/webhook-detail'
import {
  CreateWebhookForm,
  RenameWebhookForm,
  ReplaceWebhookSecretForm,
} from '@/features/webhooks/webhook-form'
import { isSignedWebhookSource } from '@/features/webhooks/webhook-state'
import { useReturnFocus } from '@/hooks/use-return-focus'

export type WebhookDeletion = {
  webhook?: Webhook
  open: boolean
  blockedWorkflowIds?: string[]
}

export type WebhookModalState = {
  createOpen: boolean
  view: { open: boolean; webhook: Webhook | null }
  rename: { open: boolean; webhook: Webhook | null }
  secret: { open: boolean; webhook: Webhook | null }
  rotate: WebhookDeletion
  deletion: WebhookDeletion
}

export const CLOSED_WEBHOOK_MODALS: WebhookModalState = {
  createOpen: false,
  view: { open: false, webhook: null },
  rename: { open: false, webhook: null },
  secret: { open: false, webhook: null },
  rotate: { open: false },
  deletion: { open: false },
}

type WebhookModalsProps = {
  state: WebhookModalState
  setState: Dispatch<SetStateAction<WebhookModalState>>
  focusAfterDelete: () => void
}

export function WebhookModals({ state, setState, focusAfterDelete }: WebhookModalsProps) {
  const { t } = useTranslation()
  const remove = useDeleteWebhook()
  const rotate = useRotateWebhookToken()
  const deleted = useRef(false)

  const patchViewWebhook = (webhook: Webhook) => {
    setState((current) =>
      current.view.webhook?.id === webhook.id
        ? { ...current, view: { ...current.view, webhook } }
        : current,
    )
  }

  const openView = (webhook: Webhook) => {
    setState((current) => ({
      ...current,
      createOpen: false,
      rename: { open: false, webhook: null },
      secret: { open: false, webhook: null },
      view: { open: true, webhook },
    }))
  }

  const closeView = () => {
    setState((current) => ({ ...current, view: { open: false, webhook: null } }))
  }

  const closeDeletion = () => {
    setState((current) => ({
      ...current,
      deletion: { open: false, blockedWorkflowIds: undefined },
    }))
  }

  const viewWebhook = state.view.webhook
  const signedSource = viewWebhook ? isSignedWebhookSource(viewWebhook.source) : false
  const customSource = viewWebhook?.source === 'custom'

  return (
    <>
      <ResponsiveModal
        open={state.createOpen}
        onOpenChange={(open) => setState((current) => ({ ...current, createOpen: open }))}
        title={t('webhooks.form.createTitle')}
        description={t('webhooks.form.createDescription')}
      >
        <CreateWebhookForm onCreated={openView} />
      </ResponsiveModal>

      <ResponsiveModal
        open={state.view.open}
        onOpenChange={(open) => {
          if (!open) closeView()
        }}
        title={viewWebhook?.name ?? t('webhooks.detail.title')}
        footer={
          viewWebhook ? (
            <ViewModalFooter
              t={t}
              signedSource={signedSource}
              customSource={customSource}
              viewWebhook={viewWebhook}
              setState={setState}
            />
          ) : undefined
        }
      >
        {viewWebhook && <WebhookDetail webhook={viewWebhook} onWebhookChange={patchViewWebhook} />}
      </ResponsiveModal>

      <ResponsiveModal
        open={state.rename.open}
        onOpenChange={(open) =>
          setState((current) => ({
            ...current,
            rename: { open, webhook: open ? current.rename.webhook : null },
          }))
        }
        title={t('webhooks.form.renameTitle')}
      >
        {state.rename.webhook && (
          <RenameWebhookForm
            webhook={state.rename.webhook}
            onSaved={(webhook) => {
              setState((current) => ({
                ...current,
                rename: { open: false, webhook: null },
                view: { open: true, webhook },
              }))
            }}
          />
        )}
      </ResponsiveModal>

      <ResponsiveModal
        open={state.secret.open}
        onOpenChange={(open) =>
          setState((current) => ({
            ...current,
            secret: { open, webhook: open ? current.secret.webhook : null },
          }))
        }
        title={t('webhooks.form.secretTitle')}
        description={t('webhooks.form.secretDescription')}
      >
        {state.secret.webhook && (
          <ReplaceWebhookSecretForm
            webhook={state.secret.webhook}
            onSaved={(webhook) => {
              setState((current) => ({
                ...current,
                secret: { open: false, webhook: null },
                view: { open: true, webhook },
              }))
            }}
          />
        )}
      </ResponsiveModal>

      <ConfirmDialog
        open={state.rotate.open}
        onOpenChange={(next) => {
          if (!next) setState((current) => ({ ...current, rotate: { open: false } }))
        }}
        title={t('webhooks.rotate.title')}
        description={t('webhooks.rotate.description', { name: state.rotate.webhook?.name ?? '' })}
        confirmLabel={t('webhooks.rotate.confirm')}
        onConfirm={() => {
          const id = state.rotate.webhook?.id
          if (!id) return
          rotate.mutate(id, {
            onSuccess: (webhook) => {
              setState((current) => ({
                ...current,
                rotate: { open: false },
                view: { open: true, webhook },
              }))
            },
          })
        }}
        isPending={rotate.isPending}
        destructive
      />

      <WebhookDeleteDialog
        deletion={state.deletion}
        onClose={closeDeletion}
        onDeleted={() => {
          deleted.current = true
          const deletedId = state.deletion.webhook?.id
          setState((current) => ({
            ...current,
            deletion: { open: false, blockedWorkflowIds: undefined },
            view:
              deletedId && current.view.webhook?.id === deletedId
                ? { open: false, webhook: null }
                : current.view,
          }))
        }}
        onBlocked={(workflowIds) =>
          setState((current) => ({
            ...current,
            deletion: { ...current.deletion, blockedWorkflowIds: workflowIds },
          }))
        }
        focusAfterDelete={focusAfterDelete}
        remove={remove}
        deletedRef={deleted}
      />
    </>
  )
}

function ViewModalFooter({
  t,
  signedSource,
  customSource,
  viewWebhook,
  setState,
}: {
  t: ReturnType<typeof useTranslation>['t']
  signedSource: boolean
  customSource: boolean
  viewWebhook: Webhook
  setState: Dispatch<SetStateAction<WebhookModalState>>
}) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          setState((current) => ({
            ...current,
            rename: { open: true, webhook: viewWebhook },
          }))
        }
      >
        {t('webhooks.actions.rename')}
      </Button>
      {signedSource && (
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setState((current) => ({
              ...current,
              secret: { open: true, webhook: viewWebhook },
            }))
          }
        >
          {t('webhooks.actions.replaceSecret')}
        </Button>
      )}
      {customSource && (
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setState((current) => ({
              ...current,
              rotate: { open: true, webhook: viewWebhook },
            }))
          }
        >
          {t('webhooks.actions.rotate')}
        </Button>
      )}
      <Button
        type="button"
        variant="destructive"
        onClick={() =>
          setState((current) => ({
            ...current,
            deletion: { open: true, webhook: viewWebhook, blockedWorkflowIds: undefined },
          }))
        }
      >
        {t('actions.delete')}
      </Button>
    </div>
  )
}

function WebhookDeleteDialog({
  deletion,
  onClose,
  onDeleted,
  onBlocked,
  focusAfterDelete,
  remove,
  deletedRef,
}: {
  deletion: WebhookDeletion
  onClose: () => void
  onDeleted: () => void
  onBlocked: (workflowIds: string[]) => void
  focusAfterDelete: () => void
  remove: ReturnType<typeof useDeleteWebhook>
  deletedRef: MutableRefObject<boolean>
}) {
  const { t } = useTranslation()
  const returnFocus = useReturnFocus((event) => {
    if (!deletedRef.current) return
    deletedRef.current = false
    event.preventDefault()
    focusAfterDelete()
  })
  const { webhook, open, blockedWorkflowIds } = deletion

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!remove.isPending && !next) onClose()
      }}
    >
      <AlertDialogContent {...returnFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('webhooks.delete.title')}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>{t('webhooks.delete.description', { name: webhook?.name ?? '' })}</p>
              {blockedWorkflowIds && blockedWorkflowIds.length > 0 ? (
                <>
                  <p className="font-medium text-destructive">{t('errors.WEBHOOK_IN_USE')}</p>
                  <WebhookInUseList workflowIds={blockedWorkflowIds} />
                </>
              ) : null}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>{t('actions.cancel')}</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => {
              if (!webhook) return
              remove.mutate(webhook.id, {
                onSuccess: onDeleted,
                onError: (error) => {
                  if (isApiError(error) && isWebhookInUseError(error)) {
                    const ids = webhookInUseWorkflowIds(error)
                    if (ids) onBlocked(ids)
                  }
                },
              })
            }}
          >
            {remove.isPending && <PendingIcon />}
            {t('actions.delete')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
