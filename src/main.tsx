import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { isDemo } from './utils/demoMode'

const start = () => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// The samples are a separate file, loaded only for the demo. If that fails, the demo
// opens empty rather than not at all.
if (isDemo()) void import('./data/prepareDemo').then(({ prepareDemo }) => prepareDemo()).catch(error => console.warn('Letty Squash: no sample data.', error)).then(start)
else start()
