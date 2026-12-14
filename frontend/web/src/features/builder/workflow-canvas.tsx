// The graph mode of the builder, loaded on demand (React.lazy): React Flow
// stays out of the entry chunk and is never fetched on small screens, where
// only the list mode is offered. It edits the same draft as the list.
import '@xyflow/react/style.css'
import type { Branch } from '@area/shared/api/types'
import { connect, connectError, removeEdge, removeStep, TRIGGER_ID } from '@area/shared/workflow'
import {
  type AriaLabelConfig,
  Background,
  type Connection,
  Controls,
  type EdgeChangeset,
  type Edge as FlowEdge,
  Handle,
  MarkerType,
  type Node,
  type NodeChangeset,
  type NodeProps,
  Panel,
  Position,
  ReactFlow,
  type XYPosition,
} from '@xyflow/react'
import { cn } from 'cn'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ServiceChip } from '@/components/ui-kit/service-chip'
import { StatusBadge } from '@/components/ui-kit/status-badge'
import { useBuilder, useStepNames } from '@/features/builder/builder-context'
import { STEPS_HEADING_ID } from '@/features/builder/dom-ids'
import { displayedPositions, withoutPositions } from '@/features/builder/layout'
import { IssueBadge, KindLabel } from '@/features/builder/step-badges'

type StepNode = Node<Record<string, never>, 'step'>

type Size = { width: number; height: number }

function toBranch(handle: string | null | undefined): Branch | undefined {
  return handle === 'true' || handle === 'false' ? handle : undefined
}

function edgeId(from: string, to: string, branch: Branch | undefined): string {
  return `${from}-${branch ?? 'next'}-${to}`
}

// React Flow names the arrow key of a keyboard move in English.
const MOVE_DIRECTIONS = ['up', 'down', 'left', 'right'] as const
type MoveDirection = (typeof MOVE_DIRECTIONS)[number]

function isMoveDirection(value: string): value is MoveDirection {
  return MOVE_DIRECTIONS.some((direction) => direction === value)
}

function StepNodeView({ id, selected }: NodeProps<StepNode>) {
  const { t } = useTranslation()
  const { issues, stepStatus } = useBuilder()
  const { name, service, serviceId, kind } = useStepNames()(id)
  const status = stepStatus(id)
  const issueCount = issues.ofNode(id).length

  return (
    <div
      className={cn(
        'flex w-64 flex-col gap-2 rounded-2xl border-2 border-transparent bg-card p-3 text-left text-card-foreground shadow-sheet transition-[border-color,box-shadow] duration-200 hover:shadow-lift',
        selected && 'border-primary',
        issueCount > 0 && 'border-destructive',
        status === 'running' && 'animate-pulse-ring',
      )}
    >
      {id !== TRIGGER_ID && <Handle type="target" position={Position.Top} />}
      <div className="flex items-center gap-2.5">
        {serviceId && <ServiceChip serviceId={serviceId} name={service} size="sm" />}
        <div className="flex min-w-0 flex-col">
          <p className="truncate text-sm font-bold tracking-tight">{name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {service} <span className="font-mono">{id}</span>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        {kind && <KindLabel kind={kind} />}
        <IssueBadge count={issueCount} />
        {status && <StatusBadge status={status} />}
      </div>
      {kind === 'condition' ? (
        <>
          <Handle
            type="source"
            id="true"
            position={Position.Bottom}
            className="left-1/4!"
            aria-label={t('builder.branch.true')}
          />
          <Handle
            type="source"
            id="false"
            position={Position.Bottom}
            className="left-3/4!"
            aria-label={t('builder.branch.false')}
          />
        </>
      ) : (
        <Handle type="source" position={Position.Bottom} />
      )}
    </div>
  )
}

const NODE_TYPES = { step: StepNodeView }

export default function WorkflowCanvas() {
  const { t } = useTranslation()
  const { draft, catalog, edit, selectedId, select, announce, focusLater, locked } = useBuilder()
  const names = useStepNames()
  const [measured, setMeasured] = useState<Record<string, Size>>({})
  const [dragged, setDragged] = useState<Record<string, XYPosition>>({})
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(new Set())
  const positions = displayedPositions(draft, catalog)

  const nodes: StepNode[] = draft.nodes.map((node) => ({
    id: node.id,
    type: 'step',
    position: dragged[node.id] ?? positions.get(node.id) ?? { x: 0, y: 0 },
    data: {},
    selected: node.id === selectedId,
    deletable: node.id !== TRIGGER_ID,
    ariaLabel: names(node.id).name,
    ...(measured[node.id] ? { measured: measured[node.id] } : {}),
  }))

  const edges: FlowEdge[] = draft.edges.map((edge) => {
    const id = edgeId(edge.from, edge.to, edge.branch)
    return {
      id,
      source: edge.from,
      target: edge.to,
      sourceHandle: edge.branch ?? null,
      selected: selectedEdges.has(id),
      markerEnd: { type: MarkerType.ArrowClosed },
      ...(edge.branch
        ? { label: t(edge.branch === 'true' ? 'builder.branch.true' : 'builder.branch.false') }
        : {}),
    }
  })

  function commitPositions(moved: ReadonlyMap<string, XYPosition>) {
    if (moved.size === 0) return
    edit({
      ...draft,
      nodes: draft.nodes.map((node) => {
        const position = moved.get(node.id)
        return position ? { ...node, position: { x: position.x, y: position.y } } : node
      }),
    })
    setDragged((current) =>
      Object.fromEntries(Object.entries(current).filter(([id]) => !moved.has(id))),
    )
  }

  function onNodesChange(changes: NodeChangeset<StepNode>) {
    const moved = new Map<string, XYPosition>()
    for (const change of changes) {
      if (change.type === 'dimensions' && change.dimensions) {
        const size = change.dimensions
        setMeasured((current) => ({ ...current, [change.id]: size }))
      } else if (change.type === 'position' && change.position) {
        const position = change.position
        if (change.dragging) setDragged((current) => ({ ...current, [change.id]: position }))
        else moved.set(change.id, position)
      } else if (change.type === 'select' && change.selected) {
        select(change.id)
      }
    }
    commitPositions(moved)
  }

  function onEdgesChange(changes: EdgeChangeset<FlowEdge>) {
    for (const change of changes) {
      if (change.type !== 'select') continue
      setSelectedEdges((current) => {
        const next = new Set(current)
        if (change.selected) next.add(change.id)
        else next.delete(change.id)
        return next
      })
    }
  }

  function onConnect(connection: Connection) {
    const result = connect(draft, {
      catalog,
      from: connection.source,
      to: connection.target,
      branch: toBranch(connection.sourceHandle),
    })
    if (!result.ok) return
    edit(result.draft)
    announce(
      t('builder.announce.linked', {
        from: names(connection.source).name,
        to: names(connection.target).name,
      }),
    )
  }

  // Removing a step links the steps around it, like the list mode does.
  function onDelete({ nodes: gone, edges: cut }: { nodes: StepNode[]; edges: FlowEdge[] }) {
    const goneIds = new Set(gone.map((node) => node.id))
    let next = draft
    for (const edge of cut) {
      if (goneIds.has(edge.source) || goneIds.has(edge.target)) continue
      next = removeEdge(next, { from: edge.source, to: edge.target })
    }
    for (const id of goneIds) next = removeStep(next, { catalog, nodeId: id })
    edit(next)
    if (selectedId && goneIds.has(selectedId)) select(null)
    // The removed node had the focus: it goes back to the top of the steps.
    if (goneIds.size > 0) {
      for (const id of goneIds) announce(t('builder.announce.removed', { name: names(id).name }))
      focusLater(STEPS_HEADING_ID)
    }
  }

  const ariaLabelConfig: Partial<AriaLabelConfig> = {
    // Keyboard moves are on: the description tells how to move a step.
    'node.a11yDescription.default': t('builder.canvas.a11y.nodeKeyboard'),
    'node.a11yDescription.keyboardDisabled': t('builder.canvas.a11y.node'),
    'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) =>
      t('builder.canvas.a11y.moved', {
        direction: isMoveDirection(direction)
          ? t(`builder.canvas.a11y.directions.${direction}`)
          : direction,
        x: Math.round(x),
        y: Math.round(y),
      }),
    'edge.a11yDescription.default': t('builder.canvas.a11y.edge'),
    'controls.ariaLabel': t('builder.canvas.a11y.controls'),
    'controls.zoomIn.ariaLabel': t('builder.canvas.a11y.zoomIn'),
    'controls.zoomOut.ariaLabel': t('builder.canvas.a11y.zoomOut'),
    'controls.fitView.ariaLabel': t('builder.canvas.a11y.fitView'),
    'controls.interactive.ariaLabel': t('builder.canvas.a11y.interactive'),
    'handle.ariaLabel': t('builder.canvas.a11y.handle'),
  }

  return (
    <section aria-labelledby={STEPS_HEADING_ID} className="flex flex-col gap-2">
      <h2
        id={STEPS_HEADING_ID}
        tabIndex={-1}
        className="font-heading text-2xl font-extrabold tracking-tight"
      >
        {t('builder.list.title')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('builder.canvas.hint')}</p>
      <div className="h-[36rem] overflow-hidden rounded-2xl bg-secondary shadow-sheet">
        <ReactFlow<StepNode, FlowEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStop={(_, node) => commitPositions(new Map([[node.id, node.position]]))}
          onConnect={onConnect}
          onDelete={onDelete}
          // Listens on the document: the locked (inert) wrapper does not stop it.
          deleteKeyCode={locked ? null : 'Backspace'}
          isValidConnection={(connection) =>
            connectError(draft, {
              catalog,
              from: connection.source,
              to: connection.target,
              branch: toBranch(connection.sourceHandle),
            }) === null
          }
          ariaLabelConfig={ariaLabelConfig}
          fitView
        >
          <Background gap={24} size={1.5} />
          <Controls showInteractive={false} />
          <Panel position="top-right">
            <Button
              variant="outline"
              size="sm"
              className="shadow-sheet"
              onClick={() => edit(withoutPositions(draft))}
            >
              {t('builder.canvas.tidy')}
            </Button>
          </Panel>
        </ReactFlow>
      </div>
    </section>
  )
}
