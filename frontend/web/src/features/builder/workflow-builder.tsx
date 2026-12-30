import { isApiError } from '@area/shared/api/problem'
import type { StepStatus, Workflow } from '@area/shared/api/types'
import {
  type Draft,
  emptyDraft,
  fromWorkflow,
  type IssueField,
  placeWorkflowErrors,
  toWorkflowInput,
  validateDraft,
  type WorkflowIssue,
} from '@area/shared/workflow'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { CircleAlertIcon } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogQuery, indexCatalog } from '@/api/catalog'
import { connectionsQuery } from '@/api/connections'
import { builderWebhooksQuery } from '@/api/webhooks'
import { workflowQuery } from '@/api/workflows'
import { MotionProvider } from '@/components/motion/motion-provider'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/ui-kit/page-header'
import { RunCalendarDays } from '@/components/ui-kit/run-calendar'
import { CanvasSkeleton } from '@/components/ui-kit/skeletons'
import {
  type BuilderContextValue,
  BuilderProvider,
  type PickerTarget,
} from '@/features/builder/builder-context'
import { BuilderToolbar } from '@/features/builder/builder-toolbar'
import { EDITOR_HEADING_ID, PICKER_HEADING_ID, TEST_HEADING_ID } from '@/features/builder/dom-ids'
import { IssueSummary } from '@/features/builder/issue-summary'
import { indexIssues } from '@/features/builder/issues'
import { withPositions } from '@/features/builder/layout'
import { LeaveGuard } from '@/features/builder/leave-guard'
import { useSaveWorkflow } from '@/features/builder/mutations'
import { NameField } from '@/features/builder/name-field'
import { StepPanel } from '@/features/builder/step-panel'
import { StepsList } from '@/features/builder/steps-list'
import { TestRunPanel } from '@/features/builder/test-run-panel'
import {
  applyDraft,
  useBuilderForm,
  useDraft,
  useHasChanges,
  useSaveAttempted,
} from '@/features/builder/use-builder-form'
import {
  CALENDAR_DAYS,
  WorkflowCalendar,
  WorkflowLastRun,
} from '@/features/workflows/workflow-activity'
import { useCatalogLabels } from '@/hooks/use-catalog-labels'
import { useFollowRun } from '@/hooks/use-follow-run'
import { useIsDesktop } from '@/hooks/use-media-query'
import { currentLanguage } from '@/i18n'
import { runDays } from '@/lib/run-days'

const WorkflowCanvas = lazy(() => import('@/features/builder/workflow-canvas'))

type View = 'graph' | 'list'

function isView(value: string): value is View {
  return value === 'graph' || value === 'list'
}

// The saved workflow's recent activity, under its title: the 14-day calendar
// as on the workflows list, then its last run.
function WorkflowActivity({ workflowId }: { workflowId: string }) {
  const { t } = useTranslation()
  const language = currentLanguage()
  return (
    <section
      aria-label={t('runCalendar.window', { days: CALENDAR_DAYS })}
      className="flex flex-wrap items-end gap-x-8 gap-y-3"
    >
      <div className="flex w-80 max-w-full flex-col gap-1">
        <RunCalendarDays days={runDays([], new Date(), CALENDAR_DAYS)} language={language} />
        <WorkflowCalendar workflowId={workflowId} language={language} />
      </div>
      <WorkflowLastRun workflowId={workflowId} language={language} />
    </section>
  )
}

// /workflows/new: an empty draft, created on the first save.
export function NewWorkflowBuilder() {
  return <WorkflowBuilder workflow={undefined} />
}

// /workflows/$workflowId: the latest version, loaded by the route.
export function EditWorkflowBuilder({ workflowId }: { workflowId: string }) {
  const { data } = useSuspenseQuery(workflowQuery(workflowId))
  return <WorkflowBuilder workflow={data} />
}

// The 422 errors of a save, from the body that was sent.
function serverIssuesOf(error: unknown, draft: Draft): WorkflowIssue[] {
  if (!isApiError(error) || error.status !== 422) return []
  const sent = toWorkflowInput(draft)
  if (!sent.ok) return []
  return placeWorkflowErrors(error.problem?.errors ?? [], sent.input).map(
    ({ code, nodeId, field, inputKey, edgeIndex }) => ({
      code,
      nodeId,
      field,
      inputKey,
      edgeIndex,
    }),
  )
}

function WorkflowBuilder({ workflow }: { workflow: Workflow | undefined }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const { data: catalogData } = useSuspenseQuery(catalogQuery())
  const catalog = useMemo(() => indexCatalog(catalogData), [catalogData])
  const { data: connectionList } = useQuery(connectionsQuery())
  const connections = connectionList?.items
  const { data: webhookList } = useQuery(builderWebhooksQuery())
  const webhooks = webhookList?.items
  const label = useCatalogLabels()
  const save = useSaveWorkflow()

  // The saved draft the form started from, and its version.
  const [base, setBase] = useState(() => ({
    draft: workflow ? fromWorkflow(workflow) : emptyDraft(),
    version: workflow?.version,
  }))
  const [serverIssues, setServerIssues] = useState<WorkflowIssue[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null)
  const [view, setView] = useState<View>('graph')
  const [runId, setRunId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [focusTarget, setFocusTarget] = useState<string | null>(null)
  const summaryRef = useRef<HTMLDivElement>(null)
  const rules = { catalog, ...(connections ? { connections } : {}) }

  const form = useBuilderForm({
    defaults: base.draft,
    canSave: (draft) => validateDraft(draft, rules).length === 0,
    onSave: (draft) => {
      const prepared = withPositions(draft, catalog)
      const sent = toWorkflowInput(prepared)
      if (!sent.ok) return
      save.mutate(
        { ...(workflow ? { workflowId: workflow.id } : {}), input: sent.input },
        {
          onSuccess: (saved) => {
            startFrom(saved)
            if (!workflow) {
              void navigate({
                to: '/workflows/$workflowId',
                params: { workflowId: saved.id },
                replace: true,
              })
            }
          },
          onError: (error) => {
            setServerIssues(serverIssuesOf(error, prepared))
            setFocusTarget('builder-issues')
          },
        },
      )
    },
    onInvalid: () => setFocusTarget('builder-issues'),
  })

  // Replaces the draft with a saved version of the workflow.
  const startFrom = useCallback(
    (saved: Workflow) => {
      const next = fromWorkflow(saved)
      setServerIssues([])
      setBase({ draft: next, version: saved.version })
      form.reset(next)
    },
    [form],
  )

  const draft = useDraft(form)
  const hasChanges = useHasChanges(form)
  // A version saved elsewhere arrived with a refetch. Our own save puts its
  // version in the cache before it is done, so it does not count.
  const newer =
    !save.isPending && base.version !== undefined && (workflow?.version ?? 0) > base.version
      ? workflow
      : undefined

  // An untouched draft follows it; a changed one waits for the user to choose.
  useEffect(() => {
    if (!newer || hasChanges) return
    setPickerTarget(null)
    startFrom(newer)
  }, [newer, hasChanges, startFrom])
  const attempted = useSaveAttempted(form)
  const clientList = validateDraft(draft, rules)
  const clientIssues = indexIssues(clientList)
  const issues = attempted ? indexIssues(clientList, serverIssues) : indexIssues(serverIssues)
  const test = useFollowRun(runId)
  const stepStatuses = new Map<string, StepStatus>(
    (test.run?.steps ?? []).map((step) => [step.nodeId, step.status]),
  )

  useEffect(() => {
    if (focusTarget === null) return
    const element =
      focusTarget === 'builder-issues' ? summaryRef.current : document.getElementById(focusTarget)
    element?.focus()
    setFocusTarget(null)
  }, [focusTarget])

  const value: BuilderContextValue = {
    form,
    draft,
    catalog,
    label,
    locked: save.isPending,
    connections,
    webhooks,
    issues,
    clientIssues,
    dismissServerIssues: (nodeId: string, field: IssueField, inputKey?: string) =>
      setServerIssues((current) =>
        current.filter(
          (issue) =>
            issue.nodeId !== nodeId ||
            issue.field !== field ||
            (inputKey !== undefined && issue.inputKey !== inputKey),
        ),
      ),
    selectedId,
    select: (nodeId) => {
      setPickerTarget(null)
      setSelectedId(nodeId)
    },
    edit: (next) => {
      applyDraft(form, next)
      // Links changed: the server's errors on links may no longer hold.
      setServerIssues((current) =>
        current.filter((issue) => issue.field !== 'edges' && issue.field !== null),
      )
    },
    pickerTarget,
    openPicker: (target) => {
      setPickerTarget(target)
      setFocusTarget(PICKER_HEADING_ID)
    },
    closePicker: () => {
      setPickerTarget(null)
      if (selectedId) setFocusTarget(EDITOR_HEADING_ID)
    },
    stepStatus: (nodeId) => stepStatuses.get(nodeId),
    announce: setAnnouncement,
    focusLater: setFocusTarget,
  }

  const title = workflow ? workflow.name : t('builder.newTitle')
  const steps = desktop ? (
    <Tabs value={view} onValueChange={(next) => isView(next) && setView(next)} className="gap-5">
      <TabsList aria-label={t('builder.views.label')}>
        <TabsTrigger value="graph">{t('builder.views.graph')}</TabsTrigger>
        <TabsTrigger value="list">{t('builder.views.list')}</TabsTrigger>
      </TabsList>
      <TabsContent value="graph" className="animate-rise">
        <Suspense fallback={<CanvasSkeleton nodes={draft.nodes.length} />}>
          <WorkflowCanvas />
        </Suspense>
      </TabsContent>
      <TabsContent value="list" className="animate-rise">
        <StepsList />
      </TabsContent>
    </Tabs>
  ) : (
    <StepsList />
  )

  return (
    <MotionProvider>
      <BuilderProvider value={value}>
        <PageHeader
          title={title}
          description={
            workflow ? t('builder.version', { version: base.version }) : t('builder.intro')
          }
          meta={workflow && <WorkflowActivity workflowId={workflow.id} />}
          actions={
            <BuilderToolbar
              workflow={workflow}
              hasChanges={hasChanges}
              saving={save.isPending}
              onSave={() => void form.handleSubmit()}
              onTestStarted={(id) => {
                setRunId(id)
                setFocusTarget(TEST_HEADING_ID)
              }}
            />
          }
        />
        {workflow?.status === 'needs_update' && (
          <Alert>
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t('builder.needsUpdate.title')}</AlertTitle>
            <AlertDescription>{t('builder.needsUpdate.description')}</AlertDescription>
          </Alert>
        )}
        {newer && hasChanges && (
          <Alert>
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t('builder.outdated.title', { version: newer.version })}</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-2">
              <p>
                {t('builder.outdated.description', { base: base.version, version: newer.version })}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPickerTarget(null)
                  startFrom(newer)
                }}
              >
                {t('builder.outdated.load', { version: newer.version })}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        <IssueSummary ref={summaryRef} />
        {/* Locked while saving: the saved version replaces the draft, so an edit
          made meanwhile would be lost. `inert` also covers the canvas. */}
        <fieldset disabled={save.isPending} inert={save.isPending} className="contents">
          <div className="max-w-xl">
            <NameField />
          </div>
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_26rem]">
            <div className="min-w-0">{steps}</div>
            {/* Remounted on a new base: inputs that keep their own text reread it. */}
            <StepPanel key={base.version} />
          </div>
        </fieldset>
        {runId && <TestRunPanel test={test} />}
        <p role="status" className="sr-only">
          {announcement}
        </p>
        <LeaveGuard hasChanges={() => !form.state.isDefaultValue} />
      </BuilderProvider>
    </MotionProvider>
  )
}
