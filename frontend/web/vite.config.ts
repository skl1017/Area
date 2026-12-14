import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Same-origin API in development: Vite forwards these paths to the gateway.
const gateway = process.env.API_PROXY_TARGET ?? 'http://localhost'
const proxied = ['/api', '/about.json', '/.well-known']

export default defineConfig({
  plugins: [
    // Before react(): generates src/routeTree.gen.ts from src/routes/. Tests
    // render routes synchronously, so they keep every component in one chunk.
    tanstackRouter({ target: 'react', autoCodeSplitting: !process.env.VITEST }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 8081,
    proxy: Object.fromEntries(
      proxied.map((path) => [path, { target: gateway, changeOrigin: true }]),
    ),
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    env: { VITE_API_URL: 'http://gateway.test' },
  },
})
