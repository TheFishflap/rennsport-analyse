import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  server: { port: 5183, strictPort: true },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
