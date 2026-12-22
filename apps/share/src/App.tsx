import { SessionInfoPanel } from '@claude-view/shared'
import type { SharePayload } from '@claude-view/shared/types/message'
import * as Sentry from '@sentry/react'
import { Check, Copy, Lock, PanelRight, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ProCloudPreviewModal } from './components/ProCloudPreviewModal'
import { ShareConversionBanner } from './components/ShareConversionBanner'
import { decryptShareBlob } from './crypto'
import {
  buildShareLandingUrl,
  initShareTelemetry,
  resolveShareCtaViewPlacement,
  type SharePlacement,
  trackShareEvent,
} from './lib/conversion-telemetry'
import { SharedConversationView } from './SharedConversationView'

type DisplayMode = 'chat' | 'developer'

function ModeToggle({ mode, onChange }: { mode: DisplayMode; onChange: (m: DisplayMode) => void }) {
  return (
    <div className="flex items-center gap-1 p-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-xs sm:text-sm shrink-0">
      {(['chat', 'developer'] as const).map((m) => (
        <button
          type="button"
          key={m}
          onClick={() => onChange(m)}
          className={[
            'px-2 sm:px-2.5 py-1 rounded transition-colors capitalize cursor-pointer',
            mode === m
              ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm'
              : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300',
          ].join(' ')}
        >
          {m}
        </button>
      ))}
    </div>
  )
}

const WORKER_URL = import.meta.env.VITE_WORKER_URL || 'https://api-share.claudeview.ai'

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  enabled: import.meta.env.PROD,
})

initShareTelemetry()

export default function App() {
  const token = window.location.pathname.split('/s/')[1]?.split('#')[0]
  const hash = window.location.hash.slice(1)
  const keyBase64url = new URLSearchParams(hash).get('k')

  const [session, setSession] = useState<SharePayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(token && keyBase64url))
  const [displayMode, setDisplayMode] = useState<DisplayMode>('chat')
  const [panelOpen, setPanelOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const viewedPlacementsRef = useRef<Set<SharePlacement>>(new Set())

  const missingToken = !token
  const missingKey = Boolean(token && !keyBase64url)

  useEffect(() => {
    const placement = resolveShareCtaViewPlacement({
      loading,
      missingToken,
      error,
      missingKey,
      hasSession: Boolean(session),
    })
    if (!placement || viewedPlacementsRef.current.has(placement)) return
    viewedPlacementsRef.current.add(placement)
    trackShareEvent('conversion_cta_viewed', {
      placement,
      tier_interest: 'pro',
    })
  }, [loading, missingToken, error, missingKey, session])

  const openProPreview = (placement: SharePlacement) => {
    trackShareEvent('conversion_cta_clicked', {
      placement,
      tier_interest: 'pro',
      target: 'pro_preview_modal',
    })
    trackShareEvent('pro_preview_interacted', {
      placement,
      action: 'modal_opened',
      tier_interest: 'pro',
    })
    setPreviewOpen(true)
  }

  useEffect(() => {
    if (!token) {
      setLoading(false)
      return
    }
    if (!keyBase64url) {
      setError('No decryption key in URL fragment. Was the link truncated?')
      setLoading(false)
      return
    }

    const start = Date.now()

    fetch(`${WORKER_URL}/api/share/${token}`)
      .then(async (res) => {
        if (!res.ok)
          throw new Error(
            res.status === 404 ? 'Share not found or has been revoked.' : 'Failed to load share.',
          )
        return res.arrayBuffer()
      })
      .then((blob) => decryptShareBlob(blob, keyBase64url))
      .then((data) => {
        setSession(data as SharePayload)
        trackShareEvent('share_decrypt_success', {
          duration_ms: Date.now() - start,
        })
      })
      .catch((err: unknown) => {
        Sentry.captureException(err)
        setError(err instanceof Error ? err.message : 'Failed to decrypt share.')
      })
      .finally(() => setLoading(false))
  }, [token, keyBase64url])

  // Show panel by default on desktop when shareMetadata exists
  useEffect(() => {
    if (session?.shareMetadata && window.innerWidth >= 1024) {
      setPanelOpen(true)
    }
  }, [session?.shareMetadata])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const copyShareUrl = async () => {
    const url = window.location.href
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setToast('Link copied')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setToast('Copy the URL from the address bar')
    }
  }

  if (loading) {
    return (
      <div
        className="min-h-[100dvh] bg-white dark:bg-gray-950 flex flex-col items-center justify-center gap-3 px-6"
        role="status"
        aria-busy="true"
      >
        <div className="w-6 h-6 rounded-full border-2 border-gray-200 dark:border-gray-800 border-t-[#d97757] animate-spin" />
        <div className="text-gray-500 dark:text-gray-400 text-sm">Decrypting conversation...</div>
      </div>
    )
  }

  if (missingToken) {
    return (
      <div className="min-h-[100dvh] bg-[#faf9f7] dark:bg-gray-950 text-gray-900 dark:text-gray-100 flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-md rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 p-7 sm:p-8 shadow-sm text-center">
          <div className="mx-auto mb-5 w-12 h-12 rounded-xl bg-[#d97757] flex items-center justify-center shadow-sm">
            <Lock className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight mb-2">claude-view Share</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed mb-6">
            Open an end-to-end encrypted share link to view a conversation here. Decryption runs
            locally in your browser from the URL fragment.
          </p>
          <div className="flex flex-col gap-2.5">
            <a
              href={buildShareLandingUrl()}
              onClick={() =>
                trackShareEvent('conversion_cta_clicked', {
                  placement: 'share_empty_state',
                  tier_interest: 'general',
                  target: 'landing_home',
                })
              }
              className="inline-flex items-center justify-center w-full px-4 py-2.5 rounded-lg bg-[#d97757] hover:bg-[#c4674a] text-white text-sm font-semibold transition-colors"
            >
              Go to claudeview.ai &rarr;
            </a>
            <button
              type="button"
              data-testid="share-pro-preview-trigger"
              onClick={() => openProPreview('share_empty_state')}
              className="inline-flex items-center justify-center gap-1.5 w-full px-4 py-2.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 text-sm font-medium transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#d97757]" aria-hidden="true" />
              <span>Preview Pro &amp; Team Cloud</span>
            </button>
          </div>
        </div>

        <ProCloudPreviewModal
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          onToast={setToast}
        />

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed left-1/2 bottom-[max(1.25rem,env(safe-area-inset-bottom))] -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 text-xs font-medium shadow-lg"
          >
            {toast}
          </div>
        )}
      </div>
    )
  }

  if (error || missingKey) {
    return (
      <div className="min-h-[100dvh] bg-[#faf9f7] dark:bg-gray-950 text-gray-900 dark:text-gray-100 flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-md rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 p-7 text-center shadow-sm">
          <p className="text-red-600 dark:text-red-400 text-sm font-medium mb-2">{error}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-5">
            Ask the sender for the complete link including the #k= fragment.
          </p>
          <a
            href={buildShareLandingUrl()}
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-xs font-medium hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
          >
            What is claude-view?
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      {/* Top header with backdrop-blur & mobile-safe widths */}
      <header className="shrink-0 z-10 border-b border-gray-200 dark:border-gray-800 bg-white/90 dark:bg-gray-950/90 backdrop-blur-sm px-3 sm:px-4 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2">
        {/* Left: branding */}
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="font-semibold text-gray-900 dark:text-white whitespace-nowrap">
            claude-view
          </span>
          <span className="hidden md:inline text-gray-400 dark:text-gray-500 whitespace-nowrap">
            Shared conversation
          </span>
        </div>

        {/* Center: view mode toggle */}
        <ModeToggle mode={displayMode} onChange={setDisplayMode} />

        {/* Right: copy + panel toggle + Cloud Pro preview + Get CLI */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={copyShareUrl}
            className="p-1.5 rounded-md text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            aria-label="Copy share link"
            title="Copy share link"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
          </button>
          {session?.shareMetadata && (
            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              className="hidden lg:inline-flex p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              title={panelOpen ? 'Hide session info' : 'Show session info'}
              aria-label={panelOpen ? 'Hide session info' : 'Show session info'}
            >
              <PanelRight className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => openProPreview('share_header')}
            className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-md border border-[#d97757]/30 bg-[#d97757]/10 text-[#b85a3a] dark:text-[#e8987d] hover:bg-[#d97757]/15 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3 h-3" aria-hidden="true" />
            <span>Cloud</span>
          </button>
          <a
            href={buildShareLandingUrl()}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackShareEvent('conversion_cta_clicked', {
                placement: 'share_header',
                tier_interest: 'general',
                target: 'landing_home',
              })
            }
            className="hidden sm:inline-flex text-xs font-medium px-3 py-1.5 rounded-md bg-gray-900 dark:bg-white text-white dark:text-gray-900 hover:bg-gray-700 dark:hover:bg-gray-200 transition-colors whitespace-nowrap"
          >
            Get claude-view &rarr;
          </a>
        </div>
      </header>

      {/* Main content: two-column on desktop, full-height scrollable thread on mobile */}
      <div className="flex flex-1 min-h-0">
        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 pt-3 sm:pt-5 px-2 sm:px-4">
            {session && (
              <SharedConversationView messages={session.messages} displayMode={displayMode} />
            )}
          </div>
          <ShareConversionBanner
            variant="footer"
            onOpenPreview={openProPreview}
            onToast={setToast}
          />
        </main>

        {/* Collapsible side panel */}
        {panelOpen && session?.shareMetadata && (
          <aside className="hidden lg:block w-72 shrink-0 border-l border-gray-200 dark:border-gray-800 p-4 overflow-y-auto">
            <SessionInfoPanel metadata={session.shareMetadata} />
            <ShareConversionBanner
              variant="sidebar"
              onOpenPreview={openProPreview}
              onToast={setToast}
            />
          </aside>
        )}
      </div>

      <ProCloudPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        onToast={setToast}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 bottom-[max(1.25rem,env(safe-area-inset-bottom))] -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  )
}
