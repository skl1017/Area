import { describe, expect, it } from 'vitest'
import type { Connection } from '../api/types'
import { index as catalog } from '../test/fixtures'
import { connectionIssue, connectionsFor, missingScopes } from './connections'
import type { Draft } from './draft'
import { validateDraft } from './rules'

function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: '0193a6c4-6f2e-7c3a-9d41-2b7f0e1a5c10',
    service: 'github',
    accountLabel: 'octocat',
    scopes: ['repo'],
    status: 'active',
    createdAt: '2026-12-14T10:00:00Z',
    updatedAt: '2026-12-14T10:00:00Z',
    ...overrides,
  }
}

const node = catalog.get('github.issue_opened')?.node
if (!node) throw new Error('fixture without github.issue_opened')

describe('connections', () => {
  const github = connection()
  const narrow = connection({ id: 'narrow', scopes: [] })
  const other = connection({ id: 'other', service: 'discord' })

  it('keeps the connections of the required service', () => {
    expect(connectionsFor(node, [github, other, narrow])).toEqual([github, narrow])
    expect(missingScopes(node, narrow)).toEqual(['repo'])
  })

  it('explains why a connection cannot be used', () => {
    const all = [github, narrow, other]
    expect(connectionIssue(node, github.id, all)).toBeNull()
    expect(connectionIssue(node, undefined, all)).toBeNull()
    expect(connectionIssue(node, 'gone', all)).toBe('CONNECTION_NOT_FOUND')
    expect(connectionIssue(node, 'other', all)).toBe('CONNECTION_WRONG_SERVICE')
    expect(connectionIssue(node, 'narrow', all)).toBe('CONNECTION_MISSING_SCOPES')
  })

  it('adds the connection issues to validateDraft when connections are given', () => {
    const draft: Draft = {
      name: 'w',
      nodes: [
        {
          id: 'trigger',
          type: 'github.issue_opened',
          connectionId: 'narrow',
          config: { repo: 'a/b' },
        },
      ],
      edges: [],
    }
    expect(validateDraft(draft, { catalog })).toEqual([])
    expect(validateDraft(draft, { catalog, connections: [narrow] })).toEqual([
      {
        code: 'CONNECTION_MISSING_SCOPES',
        nodeId: 'trigger',
        field: 'connectionId',
        inputKey: null,
        edgeIndex: null,
      },
    ])
  })
})
