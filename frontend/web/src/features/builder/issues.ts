// The problems shown in the builder: those the client finds (validateDraft)
// and those of the last 422, placed on a node and a field.
import type { IssueField, WorkflowIssue } from '@area/shared/workflow'

export type IssueIndex = {
  all: readonly WorkflowIssue[]
  // Issues of a node; `null` for those of the workflow (name, links…).
  ofNode: (nodeId: string | null) => readonly WorkflowIssue[]
  // The first issue of a field of a node (`config` with its input key).
  ofField: (nodeId: string, field: IssueField, inputKey?: string) => WorkflowIssue | undefined
}

function issueId(issue: WorkflowIssue): string {
  return [issue.code, issue.nodeId, issue.field, issue.inputKey, issue.edgeIndex].join('|')
}

const NONE: readonly WorkflowIssue[] = []

// One entry per distinct issue, the client's first.
export function indexIssues(...lists: readonly (readonly WorkflowIssue[])[]): IssueIndex {
  const seen = new Set<string>()
  const all: WorkflowIssue[] = []
  for (const issue of lists.flat()) {
    const id = issueId(issue)
    if (seen.has(id)) continue
    seen.add(id)
    all.push(issue)
  }
  const byNode = new Map<string | null, WorkflowIssue[]>()
  for (const issue of all) {
    const list = byNode.get(issue.nodeId) ?? []
    list.push(issue)
    byNode.set(issue.nodeId, list)
  }
  return {
    all,
    ofNode: (nodeId) => byNode.get(nodeId) ?? NONE,
    ofField: (nodeId, field, inputKey) =>
      byNode
        .get(nodeId)
        ?.find(
          (issue) =>
            issue.field === field && (inputKey === undefined || issue.inputKey === inputKey),
        ),
  }
}

// Issues without a field of their own: shown with the node, not on an input.
export function nodeLevelIssues(issues: readonly WorkflowIssue[]): WorkflowIssue[] {
  return issues.filter(
    (issue) => issue.field === null || issue.field === 'type' || issue.field === 'id',
  )
}
