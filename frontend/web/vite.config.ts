import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Same-origin API in development: Vite forwards these paths to the gateway.
const gateway = process.env.API_PROXY_TARGET ?? 'http://localhost:8080'
const proxied = ['/api', '/about.json', '/.well-known']

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
