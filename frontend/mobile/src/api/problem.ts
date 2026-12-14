import type { components } from './generated/auth'

export type Problem = components['schemas']['Problem']

// Every failed API call ends as an ApiError: `problem` is the RFC 9457 body
// sent by the server, or null when the server could not be reached.
export class ApiError extends Error {
  readonly problem: Problem | null

  constructor(problem: Problem | null) {
    super(problem?.code ?? 'NETWORK')
    this.name = 'ApiError'
    this.problem = problem
  }
}

type Result<Data> = { data?: Data; error?: Problem; response: Response }

// Runs an openapi-fetch call: returns its data, or throws an ApiError.
export async function send<Data>(call: () => Promise<Result<Data>>): Promise<Data> {
  let result: Result<Data>
  try {
    result = await call()
  } catch {
    throw new ApiError(null)
  }
  const { data, error, response } = result
  if (!response.ok) throw new ApiError(error ?? null)
  return data as Data
}
