// Typed API clients generated from the OpenAPI contract (doc/api/v0), built by
// @area/shared on the web session. Every other module of api/ binds the
// shared calls and queryOptions() to these clients.
import { createApiClients } from '@area/shared/api/client'
import { clientOptions } from '@/api/options'
import { session } from '@/lib/session'

export const api = createApiClients({ ...clientOptions, session })
