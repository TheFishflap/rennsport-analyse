import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { doku } from './doku.ts'

export default defineConfig({
  plugins: [doku(), react()],
  worker: { format: 'es' },
  server: { port: 5183, strictPort: true },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
