import * as Sentry from '@sentry/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AuthProvider } from './hooks/use-auth'
import { PostHogTelemetryProvider } from './providers/PostHogTelemetryProvider'
import { router } from './router'
import './index.css'

// iOS PWA anti-zoom gesture lock (prevents involuntary standalone pinch trapping).
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false })
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false })

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,
  tracesSampleRate: 0.1,
  enabled: import.meta.env.PROD,
})

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <PostHogTelemetryProvider>
          <RouterProvider router={router} />
          <Toaster
            position="bottom-right"
            richColors
            toastOptions={{
              style: { fontFamily: 'var(--font-sans)' },
            }}
          />
        </PostHogTelemetryProvider>
      </QueryClientProvider>
    </AuthProvider>
  </StrictMode>,
)
