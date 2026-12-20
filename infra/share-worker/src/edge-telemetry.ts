const SAFE_LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/
const SAFE_TZ_RE = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+){0,3}$/

export function parseAcceptLanguage(header: string | null): { primary: string; list: string } {
  if (!header?.trim()) return { primary: '', list: '' }
  const tags: string[] = []
  for (const part of header.split(',')) {
    const tag = (part.split(';')[0] ?? '').trim().replace(/_/g, '-')
    if (SAFE_LANG_RE.test(tag) && !tags.includes(tag)) {
      tags.push(tag)
      if (tags.length >= 4) break
    }
  }
  return { primary: tags[0] ?? '', list: tags.join(',') }
}

export function parseUserAgentEnums(ua: string | null): Record<string, string> {
  const s = (ua ?? '').slice(0, 512)
  if (!s) return {}
  let os = ''
  if (/(?:iPhone|iPad|iPod).*?OS \d/i.test(s)) os = /iPad/i.test(s) ? 'iPadOS' : 'iOS'
  else if (/Android\s+\d/i.test(s)) os = 'Android'
  else if (/CrOS/i.test(s)) os = 'ChromeOS'
  else if (/Mac OS X/i.test(s)) os = 'Mac OS X'
  else if (/Windows NT/i.test(s)) os = 'Windows'
  else if (/Linux/i.test(s)) os = 'Linux'

  let browser = ''
  const rules: Array<[string, RegExp]> = [
    ['Edge', /Edg(?:A|iOS)?\//i],
    ['Firefox', /(?:Firefox|FxiOS)\//i],
    ['Chrome iOS', /CriOS\//i],
    ['Chrome', /Chrome\//i],
    ['Mobile Safari', /Version\/.*Mobile.*Safari/i],
    ['Safari', /Version\/.*Safari/i],
    ['iOS WebView', /(?:iPhone|iPad|iPod).*AppleWebKit\/.*Mobile/i],
  ]
  for (const [name, re] of rules) {
    if (re.test(s)) {
      browser = name
      break
    }
  }
  const deviceType = /iPad|Tablet/i.test(s)
    ? 'Tablet'
    : /iPhone|iPod|Mobile|Android/i.test(s)
      ? 'Mobile'
      : 'Desktop'
  return {
    $device_type: deviceType,
    ...(browser ? { $browser: browser } : {}),
    ...(os ? { $os: os } : {}),
  }
}

export function extractShareEdgeContext(request?: Request): Record<string, unknown> {
  if (!request) return {}
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf
  const out: Record<string, unknown> = {}
  if (cf && typeof cf === 'object') {
    if (typeof cf.country === 'string' && /^[A-Z]{2}$/.test(cf.country.toUpperCase())) {
      const cc = cf.country.toUpperCase()
      out.cf_country = cc
      out.$geoip_country_code = cc
    }
    if (typeof cf.continent === 'string' && /^[A-Z]{2}$/.test(cf.continent.toUpperCase())) {
      const cont = cf.continent.toUpperCase()
      out.cf_continent = cont
      out.$geoip_continent_code = cont
    }
    if (typeof cf.region === 'string' && cf.region.trim()) {
      const region = cf.region
        .trim()
        .replace(/[^\w .-]+/g, '')
        .slice(0, 64)
      if (region) {
        out.cf_region = region
        out.$geoip_subdivision_1_name = region
      }
    }
    if (typeof cf.city === 'string' && cf.city.trim()) {
      const city = cf.city
        .trim()
        .replace(/[^\w .-]+/g, '')
        .slice(0, 64)
      if (city) {
        out.cf_city = city
        out.$geoip_city_name = city
      }
    }
    if (typeof cf.timezone === 'string' && SAFE_TZ_RE.test(cf.timezone)) {
      out.cf_timezone = cf.timezone
      out.$geoip_time_zone = cf.timezone
      out.$timezone = cf.timezone
    }
    if (typeof cf.colo === 'string' && /^[A-Z]{3}$/.test(cf.colo.toUpperCase())) {
      out.cf_colo = cf.colo.toUpperCase()
    }
  }
  const acceptLang = parseAcceptLanguage(request.headers.get('Accept-Language'))
  if (acceptLang.primary) {
    out.accept_language_primary = acceptLang.primary
    out.$browser_language = acceptLang.primary
    out.$browser_language_prefix = acceptLang.primary.split('-')[0].toLowerCase()
  }
  if (acceptLang.list) out.accept_language = acceptLang.list
  Object.assign(out, parseUserAgentEnums(request.headers.get('User-Agent')))
  try {
    out.$host = new URL(request.url).hostname
  } catch {
    // Ignore malformed test URLs.
  }
  return out
}
