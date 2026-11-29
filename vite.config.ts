import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { offlineAppShell } from './scripts/offlinePlugin.ts'
import { assertClubEnvironment } from './src/lib/clubConfig.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  assertClubEnvironment(loadEnv(mode, process.cwd(), 'VITE_'))
  return { plugins: [react(), tailwindcss(), offlineAppShell()] }
})
