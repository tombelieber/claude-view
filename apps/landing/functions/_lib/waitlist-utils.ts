/**
 * Pure utility functions for the waitlist CF Pages Function.
 * Underscore prefix in functions/_lib/ = not treated as a CF Pages route.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const CODE_LENGTH = 8

/** Generate an 8-char URL-safe referral code using crypto.getRandomValues. */
export function generateReferralCode(): string {
  const values = crypto.getRandomValues(new Uint8Array(CODE_LENGTH))
  return Array.from(values, (v) => ALPHABET[v % ALPHABET.length]).join('')
}

/** Validate email format. No MX check — keep it fast. */
export function isValidEmail(email: string): boolean {
  if (!email || email.length >= 254) return false
  // RFC 5322 simplified: local@domain, no spaces, at least one dot in domain
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

/** Top disposable / throwaway email domains rejected from waitlist signups. */
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  'bccto.me',
  'burnermail.io',
  'chacuo.net',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxkitten.com',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailnesia.com',
  'mailsac.com',
  'mintemail.com',
  'moakt.com',
  'mohmal.com',
  'mytemp.email',
  'nada.email',
  'pokemail.net',
  'sharklasers.com',
  'spam4.me',
  'spambox.us',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'throwaway.email',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trashmail.com',
  'wegwerfmail.de',
  'yopmail.com',
])

/** Returns true if an email belongs to a known disposable domain (or subdomain thereof). */
export function isDisposableEmail(email: string): boolean {
  const atIndex = email.lastIndexOf('@')
  if (atIndex === -1) return false
  const domain = email
    .slice(atIndex + 1)
    .trim()
    .toLowerCase()
  if (!domain) return false
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true
  const parts = domain.split('.')
  for (let i = 1; i < parts.length - 1; i++) {
    if (DISPOSABLE_EMAIL_DOMAINS.has(parts.slice(i).join('.'))) return true
  }
  return false
}

/** Returns true if the honeypot field was filled (= bot). */
export function checkHoneypot(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.length > 0
}

/** Build share text for X/Twitter intent. */
export function buildShareText(referralCode: string, siteUrl: string): string {
  return `I just joined the claude-view waitlist — Mission Control for AI coding agents. Join me: ${siteUrl}?ref=${referralCode}`
}
