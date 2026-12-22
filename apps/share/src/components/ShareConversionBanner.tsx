import { Check, Copy, Lock, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { INSTALL_COMMAND, type SharePlacement, trackShareEvent } from '../lib/conversion-telemetry'

interface ShareConversionBannerProps {
  variant: 'footer' | 'sidebar'
  onOpenPreview: (placement: SharePlacement) => void
  onToast: (message: string) => void
}

export function ShareConversionBanner({
  variant,
  onOpenPreview,
  onToast,
}: ShareConversionBannerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const hasTrackedRef = useRef(false)
  const [copied, setCopied] = useState(false)
  const placement: SharePlacement = variant === 'sidebar' ? 'share_sidebar' : 'share_footer'

  useEffect(() => {
    const el = containerRef.current
    if (!el || hasTrackedRef.current) return
    const emitViewed = () => {
      if (hasTrackedRef.current) return
      hasTrackedRef.current = true
      trackShareEvent('conversion_cta_viewed', {
        placement,
        tier_interest: 'pro',
      })
    }
    if (typeof IntersectionObserver === 'undefined') {
      emitViewed()
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          emitViewed()
          observer.disconnect()
          break
        }
      },
      { threshold: 0.1 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [placement])

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_COMMAND)
      setCopied(true)
      onToast('Install command copied')
      trackShareEvent('pro_preview_interacted', {
        placement,
        action: 'install_copied',
        tier_interest: 'general',
      })
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      onToast('Copy failed — use curl -fsSL https://get.claudeview.ai/install.sh | sh')
    }
  }

  if (variant === 'sidebar') {
    return (
      <div
        ref={containerRef}
        className="mt-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-900/80 p-3.5"
      >
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#b85a3a] dark:text-[#e8987d] mb-1">
          <Sparkles className="w-3 h-3" aria-hidden="true" />
          Pro &amp; Team Cloud
        </div>
        <p className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed mb-3">
          Need persistent team share libraries, expiry controls, or hosted mobile relay?
        </p>
        <button
          type="button"
          onClick={() => onOpenPreview('share_sidebar')}
          className="w-full py-2 px-3 rounded-lg bg-[#d97757] hover:bg-[#c4674a] text-white text-xs font-semibold transition-colors cursor-pointer"
        >
          Preview Cloud Tiers
        </button>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="border-t border-gray-200 dark:border-gray-800 bg-gray-50/90 dark:bg-gray-900/90 backdrop-blur-sm px-3 sm:px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shrink-0"
    >
      <div className="max-w-3xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 text-xs text-gray-600 dark:text-gray-400">
          <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
          <span className="truncate">
            Shared with{' '}
            <strong className="font-semibold text-gray-900 dark:text-gray-100">claude-view</strong>{' '}
            <span className="hidden sm:inline">&middot; E2E encrypted &middot; MIT local CLI</span>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyCli}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-xs font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-gray-400" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied CLI' : 'Install Free CLI'}</span>
          </button>

          <button
            type="button"
            data-testid="share-pro-preview-trigger"
            onClick={() => onOpenPreview('share_footer')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d97757] hover:bg-[#c4674a] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Pro &amp; Team Cloud</span>
          </button>
        </div>
      </div>
    </div>
  )
}
