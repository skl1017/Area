// Reads a template file only to know which accounts to ask for. The server
// gets the file itself, unchanged, and is the one that checks it.
import type { CatalogEntry } from '@area/shared/api/catalog'
import type { Connection } from '@area/shared/api/types'
import { connectionsFor, missingScopes } from '@area/shared/workflow'

export type ServiceRequirement = {
  service: CatalogEntry['service']
  // The connections that can run every step of the service in this file.
  usable: Connection[]
}

// Node types of the trigger and the nodes; none if the file is not readable.
export function templateNodeTypes(text: string): string[] {
  try {
    const { trigger, nodes } = JSON.parse(text)
    return [trigger, ...nodes].map((node) => node.type).filter((type) => typeof type === 'string')
  } catch {
    return []
  }
}

export function serviceRequirements(
  types: readonly string[],
  catalog: ReadonlyMap<string, CatalogEntry>,
  connections: readonly Connection[],
): ServiceRequirement[] {
  const requirements = new Map<string, ServiceRequirement>()
  for (const type of types) {
    const entry = catalog.get(type)
    const id = entry?.node.requires?.connection
    if (!entry || !id) continue
    const usable = requirements.get(id)?.usable ?? connectionsFor(entry.node, connections)
    requirements.set(id, {
      service: entry.service,
      usable: usable.filter(
        (connection) =>
          connection.status !== 'paused_auth' && missingScopes(entry.node, connection).length === 0,
      ),
    })
  }
  return [...requirements.values()]
}
