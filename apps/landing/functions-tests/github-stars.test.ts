import { afterEach, expect, it, vi } from 'vitest'
import { readGitHubStars } from '../../../infra/growth-worker/src/github'

afterEach(() => vi.unstubAllGlobals())
const page = (about: unknown) =>
  `<script type="application/json" data-target="react-app.embeddedData">${JSON.stringify({ payload: { sidebarAbout: about } })}</script>`
it('uses the exact first-party page metadata when shared REST quota is exhausted', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.startsWith('https://api.github.com/')
      ? new Response('', { status: 403 })
      : new Response(
          page({ ownerLogin: 'tombelieber', repoName: 'claude-view', stargazerCount: 121 }),
        ),
  )
  await expect(readGitHubStars()).resolves.toEqual({ count: 121, source: 'github_public_page' })
})
it.each([
  { ownerLogin: 'other', repoName: 'claude-view', stargazerCount: 121 },
  { ownerLogin: 'tombelieber', repoName: 'claude-view', stargazerCount: '1.2k' },
  { ownerLogin: 'tombelieber', repoName: 'claude-view', stargazerCount: -1 },
])('fails closed on changed page schema or wrong repository', async (about) => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.startsWith('https://api.github.com/')
      ? new Response('', { status: 429 })
      : new Response(page(about)),
  )
  await expect(readGitHubStars()).rejects.toThrow('github_exact_count_unavailable')
})
