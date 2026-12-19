import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'

// iOS PWA anti-zoom gesture lock (prevents involuntary standalone pinch trapping).
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false })
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false })

const rootEl = document.getElementById('root')
if (rootEl) {
  createRoot(rootEl).render(<App />)
}
