const REPO = 'tombelieber/claude-view'
function exactCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
/** Public page fallback is schema-checked, never rounded badge text or README content. */
export async function readGitHubStars(): Promise<{ count: number; source: string }> {
  const response = await fetch(`https://api.github.com/repos/${REPO}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'claude-view-growth',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  })
  if (response.ok) {
    const data = (await response.json()) as { full_name?: string; stargazers_count?: unknown }
    if (data.full_name !== REPO || !exactCount(data.stargazers_count))
      throw new Error('invalid_github_snapshot')
    return { count: data.stargazers_count, source: 'github_rest' }
  }
  if (![403, 429].includes(response.status)) throw new Error(`github_http_${response.status}`)
  const page = await fetch(`https://github.com/${REPO}`, {
    headers: { 'User-Agent': 'claude-view-growth' },
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  })
  if (!page.ok) throw new Error(`github_page_http_${page.status}`)
  const html = await page.text()
  if (html.length > 3000000) throw new Error('github_page_too_large')
  for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (
      !/data-target="react-app\.embeddedData"/.test(script[1]) ||
      !/type="application\/json"/.test(script[1])
    )
      continue
    const data = JSON.parse(script[2]) as {
      payload?: {
        sidebarAbout?: { ownerLogin?: string; repoName?: string; stargazerCount?: unknown }
      }
    }
    const about = data.payload?.sidebarAbout
    if (
      about?.ownerLogin === 'tombelieber' &&
      about.repoName === 'claude-view' &&
      exactCount(about.stargazerCount)
    )
      return { count: about.stargazerCount, source: 'github_public_page' }
  }
  throw new Error('github_exact_count_unavailable')
}
