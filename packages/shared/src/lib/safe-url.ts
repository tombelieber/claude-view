/**
 * URL and MIME validation helpers for untrusted session/conversation content.
 */

const SAFE_IMAGE_MIME_RE = /^image\/(png|jpeg|gif|webp)$/i

/** Allow only explicit http:// or https:// URLs on untrusted links/images. */
export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!/^https?:\/\//i.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Allow only safe raster image MIME types for data: URIs (excludes image/svg+xml). */
export function isSafeImageMime(mediaType: string | null | undefined): boolean {
  if (typeof mediaType !== 'string') return false
  return SAFE_IMAGE_MIME_RE.test(mediaType.trim())
}
