import { ArrowUpRight, Check, Copy, Lock, ShieldCheck, Sparkles, Users, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  buildShareWaitlistUrl,
  INSTALL_COMMAND,
  type ShareTierInterest,
  trackShareEvent,
} from '../lib/conversion-telemetry'

interface ProCloudPreviewModalProps {
  open: boolean
  initialTier?: 'pro' | 'team'
  onClose: () => void
  onToast: (message: string) => void
}

const TIER_DETAILS: Record<
  'pro' | 'team',
  {
    name: string
    badge: string
    tagline: string
    cta: string
    features: string[]
  }
> = {
  pro: {
    name: 'Pro Cloud',
    badge: 'Individual · Early Access',
    tagline: 'Zero-setup hosted infrastructure for solo builders across desktop and phone.',
    cta: 'Join Pro Cloud Waitlist',
    features: [
      'Unlimited persistent encrypted share links & custom expiry controls',
      'Zero-setup hosted E2E mobile relay with instant push notifications',
      'Cross-machine encrypted session metadata & settings sync',
      'Priority access to parallel workflow runner',
    ],
  },
  team: {
    name: 'Team Cloud',
    badge: 'Org Cloud · Early Access',
    tagline: 'Shared session libraries, team spend visibility, and governance for AI-first teams.',
    cta: 'Join Team Cloud Waitlist',
    features: [
      'Shared org library on share.claudeview.ai with member-only access',
      'Aggregated team USD spend, cache-hit & AI Fluency dashboards',
      'Per-project cost budgets, Slack/webhook alerts & retention policies',
      'Shared workflow templates, RBAC, SSO/SAML & audit exports',
    ],
  },
}

export function ProCloudPreviewModal({
  open,
  initialTier = 'pro',
  onClose,
  onToast,
}: ProCloudPreviewModalProps) {
  const [tier, setTier] = useState<'pro' | 'team'>(initialTier)
  const [copiedCmd, setCopiedCmd] = useState(false)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (open) {
      setTier(initialTier)
      if (window.matchMedia('(pointer: fine)').matches) {
        window.setTimeout(() => closeButtonRef.current?.focus(), 0)
      }
    }
  }, [open, initialTier])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        trackShareEvent('pro_preview_interacted', {
          placement: 'share_preview_modal',
          action: 'modal_closed',
          tier_interest: tier,
        })
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose, tier])

  if (!open) return null

  const active = TIER_DETAILS[tier]
  const waitlistHref = buildShareWaitlistUrl(tier)

  const handleTierSwitch = (next: 'pro' | 'team') => {
    setTier(next)
    trackShareEvent('pro_preview_interacted', {
      placement: 'share_preview_modal',
      action: 'tier_selected',
      tier_interest: next,
    })
  }

  const handleDismiss = () => {
    trackShareEvent('pro_preview_interacted', {
      placement: 'share_preview_modal',
      action: 'modal_closed',
      tier_interest: tier,
    })
    onClose()
  }

  const handleCopyInstall = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_COMMAND)
      setCopiedCmd(true)
      onToast('Install command copied')
      trackShareEvent('pro_preview_interacted', {
        placement: 'share_preview_modal',
        action: 'install_copied',
        tier_interest: tier,
      })
      window.setTimeout(() => setCopiedCmd(false), 2000)
    } catch {
      onToast('Copy command manually from dialog')
    }
  }

  const handleWaitlistClick = (selectedTier: ShareTierInterest) => {
    trackShareEvent('conversion_cta_clicked', {
      placement: 'share_preview_modal',
      tier_interest: selectedTier,
      target: 'pricing_handoff',
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-4">
      <button
        type="button"
        aria-label="Close preview"
        onClick={handleDismiss}
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px] cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pro-preview-title"
        data-testid="pro-preview-dialog"
        className="relative z-10 w-full md:max-w-lg max-h-[88dvh] overflow-y-auto rounded-t-2xl md:rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-2xl px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:p-6"
      >
        {/* Mobile sheet indicator (hidden on >= 768px centered dialog) */}
        <div
          className="md:hidden mx-auto mb-3 h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-700"
          aria-hidden="true"
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#d97757]/10 text-[#b85a3a] dark:text-[#e8987d] text-[11px] font-semibold uppercase tracking-wide mb-1.5">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              Cloud Preview
            </div>
            <h2 id="pro-preview-title" className="text-lg font-semibold tracking-tight">
              claude-view Pro &amp; Team Cloud
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={handleDismiss}
            aria-label="Close preview"
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tier switcher */}
        <div
          role="tablist"
          aria-label="Preview Cloud tier"
          className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-gray-100 dark:bg-gray-800/80 mb-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tier === 'pro'}
            onClick={() => handleTierSwitch('pro')}
            className={[
              'flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer',
              tier === 'pro'
                ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-xs'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200',
            ].join(' ')}
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            Pro Cloud
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tier === 'team'}
            onClick={() => handleTierSwitch('team')}
            className={[
              'flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer',
              tier === 'team'
                ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-xs'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200',
            ].join(' ')}
          >
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            Team Cloud
          </button>
        </div>

        {/* Active tier details */}
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/60 p-4 mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <span className="text-sm font-semibold text-gray-900 dark:text-white">
              {active.name}
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-gray-200/70 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
              {active.badge}
            </span>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed mb-3">
            {active.tagline}
          </p>
          <ul className="space-y-2">
            {active.features.map((feat) => (
              <li
                key={feat}
                className="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300 leading-snug"
              >
                <Check className="w-3.5 h-3.5 text-[#d97757] mt-0.5 shrink-0" aria-hidden="true" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Primary waitlist handoff CTA */}
        <a
          href={waitlistHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => handleWaitlistClick(tier)}
          className="flex items-center justify-center gap-1.5 w-full py-2.5 px-4 rounded-xl bg-[#d97757] hover:bg-[#c4674a] text-white text-sm font-semibold transition-colors shadow-xs"
        >
          <span>{active.cta}</span>
          <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
        </a>

        {/* Free local OSS guarantee + inline tap-to-copy CLI */}
        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-800">
          <div className="flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-300 mb-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Local CLI is MIT open source &amp; $0 forever — try it now:</span>
          </div>
          <button
            type="button"
            onClick={handleCopyInstall}
            className="w-full min-w-0 flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 hover:bg-gray-100 dark:hover:bg-gray-800 px-3 py-2 text-left transition-colors cursor-pointer"
            aria-label="Copy claude-view install command"
          >
            <code className="text-[12px] font-mono text-gray-800 dark:text-gray-200 truncate flex-1">
              {INSTALL_COMMAND}
            </code>
            {copiedCmd ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-gray-400 shrink-0" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
