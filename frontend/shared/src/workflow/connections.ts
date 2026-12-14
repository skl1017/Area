// Which of the user's connections a node may use: one of the service it
// `requires`, granting every scope it needs. Same codes as the Worker's checks
// (CONNECTION_*), so one translation serves both.
import type { CatalogNode, Connection } from '../api/types'

export type ConnectionIssueCode =
  'CONNECTION_NOT_FOUND' | 'CONNECTION_WRONG_SERVICE' | 'CONNECTION_MISSING_SCOPES'

// The connections of the service a node requires; none when it requires none.
export function connectionsFor(
  node: CatalogNode,
  connections: readonly Connection[],
): Connection[] {
  const service = node.requires?.connection
  return service ? connections.filter((connection) => connection.service === service) : []
}

// The scopes the node needs that the connection does not grant.
export function missingScopes(node: CatalogNode, connection: Connection): string[] {
  const granted = new Set(connection.scopes)
  return (node.requires?.scopes ?? []).filter((scope) => !granted.has(scope))
}

// Why a node cannot use `connectionId`, or null. A missing connection is
// CONNECTION_REQUIRED, checked with the other rules (validateDraft).
export function connectionIssue(
  node: CatalogNode,
  connectionId: string | undefined,
  connections: readonly Connection[],
): ConnectionIssueCode | null {
  if (!connectionId || !node.requires) return null
  const connection = connections.find((candidate) => candidate.id === connectionId)
  if (!connection) return 'CONNECTION_NOT_FOUND'
  if (connection.service !== node.requires.connection) return 'CONNECTION_WRONG_SERVICE'
  return missingScopes(node, connection).length > 0 ? 'CONNECTION_MISSING_SCOPES' : null
}
