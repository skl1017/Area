import { createApiClients } from '@area/shared/api/client'
import { clientOptions } from '@/api/options'
import { session } from '@/auth/session'

export const api = createApiClients({ ...clientOptions, session })
