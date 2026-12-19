import { type CodeRenderContextValue, CodeRenderProvider } from '@claude-view/shared'
import { useEffect, useMemo, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { AuthBanner } from './components/AuthBanner'
import { CodeBlock } from './components/CodeBlock'
import { ColdStartOverlay } from './components/ColdStartOverlay'
import { CommandPalette } from './components/CommandPalette'
import { Header } from './components/Header'
import { ErrorState, LiveMonitorSkeleton } from './components/LoadingStates'
import { CompactCodeBlock } from './components/live/CompactCodeBlock'
import { useLiveSSE } from './components/live/use-live-sessions'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { Banner } from './components/ui/Banner'
import { useIndexingProgress } from './hooks/use-indexing-progress'
import { useJourneyTelemetry } from './hooks/use-journey-telemetry'
import { useNotificationSound } from './hooks/use-notification-sound'
import { usePatternAlert } from './hooks/use-pattern-alert'
import { useProjectSummaries } from './hooks/use-projects'
import { useTheme } from './hooks/use-theme'
import { useAppStore } from './store/app-store'
import { useLiveCommandStore } from './store/live-command-context'
import { useActiveSessions, useIsLiveInitialized } from './store/live-session-store'

export default function App() {
  const { data: summaries, isLoading, error, refetch } = useProjectSummaries()
  const {
    isCommandPaletteOpen,
    openCommandPalette,
    closeCommandPalette,
    sidebarCollapsed,
    toggleSidebar,
  } = useAppStore()
  useTheme() // Apply dark class to <html>
  useJourneyTelemetry() // anonymous feature_opened + journey (server-gated)
  const indexingProgress = useIndexingProgress()
  useLiveSSE() // SSE transport — pushes events into zustand store
  const activeSessions = useActiveSessions()
  const liveInitialized = useIsLiveInitialized()
  const {
    settings: soundSettings,
    updateSettings: updateSoundSettings,
    previewSound,
    audioUnlocked,
  } = useNotificationSound(activeSessions, { initialized: liveInitialized })
  const liveContext = useLiveCommandStore((s) => s.context)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  usePatternAlert()

  // Provide shiki-based code renderers to shared components via context
  const codeRenderValue = useMemo<CodeRenderContextValue>(
    () => ({ CodeBlock, CompactCodeBlock }),
    [],
  )

  // Global keyboard shortcut: Cmd+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        openCommandPalette()
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'b') {
        e.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [openCommandPalette, toggleSidebar])

  // Loading state - show live monitor skeleton (home page is mission control)
  if (isLoading) {
    return (
      // biome-ignore lint/a11y/useSemanticElements: role="status" is the right
      // ARIA pattern for a full-page loading live-region announcement. <output>
      // is for form computation results and would be semantically wrong here.
      <div
        className="min-h-screen bg-gray-50 dark:bg-gray-950"
        role="status"
        aria-busy="true"
        aria-label="Loading application"
      >
        <div className="h-14 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 animate-pulse" />
        <LiveMonitorSkeleton />
      </div>
    )
  }

  // Error state with retry button
  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center">
        <ErrorState message={error.message} onRetry={() => refetch()} />
      </div>
    )
  }

  return (
    <CodeRenderProvider value={codeRenderValue}>
      <div className="h-[100dvh] flex flex-col bg-white dark:bg-gray-950 overflow-x-clip">
        <a href="#main" className="skip-to-content">
          Skip to content
        </a>
        <Header
          soundSettings={soundSettings}
          onSoundSettingsChange={updateSoundSettings}
          onSoundPreview={previewSound}
          audioUnlocked={audioUnlocked}
          onOpenMobileMenu={() => setMobileNavOpen(true)}
        />
        <AuthBanner />
        <Banner variant="experimental" layout="bar" dismissKey="cli-beta-dismissed">
          <strong>CLI Interaction</strong> is in public beta. You can spawn and control Claude Code
          sessions directly from the Live Monitor. Feedback and bug reports welcome!
        </Banner>
        <ColdStartOverlay progress={indexingProgress} />

        <div className="flex-1 flex min-w-0 overflow-hidden relative">
          <div className="hidden md:flex shrink-0">
            <Sidebar projects={summaries ?? []} collapsed={sidebarCollapsed} />
          </div>
          {mobileNavOpen && (
            <div className="fixed inset-0 z-50 md:hidden flex">
              <button
                type="button"
                aria-label="Close navigation menu"
                className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
                onClick={() => setMobileNavOpen(false)}
              />
              <div className="relative z-10 flex h-full max-w-[85vw] shadow-2xl">
                <Sidebar projects={summaries ?? []} collapsed={false} />
              </div>
            </div>
          )}

          <main id="main" className="flex-1 min-w-0 overflow-y-auto bg-gray-50 dark:bg-gray-950">
            <Outlet context={{ summaries: summaries ?? [], indexingProgress }} />
          </main>
        </div>

        <StatusBar projects={summaries ?? []} />

        <CommandPalette
          isOpen={isCommandPaletteOpen}
          onClose={closeCommandPalette}
          projects={summaries ?? []}
          liveContext={liveContext ?? undefined}
        />
      </div>
    </CodeRenderProvider>
  )
}
