// Generates one TypeScript file per OpenAPI spec of the server contract.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const specs = ['auth', 'connector', 'workflow', 'run', 'hook']
const specDir = process.env.API_SPEC_DIR ?? '../../doc/api/v0'
const root = fileURLToPath(new URL('..', import.meta.url))

for (const name of specs) {
  execFileSync(
    'npx',
    ['openapi-typescript', `${specDir}/${name}.openapi.yaml`, '-o', `src/api/generated/${name}.ts`],
    { cwd: root, stdio: 'inherit' },
  )
}
