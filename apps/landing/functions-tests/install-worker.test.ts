import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../../../infra/install-worker/src/index'

const env = { GITHUB_RAW_BASE: 'https://raw.githubusercontent.com/tombelieber/claude-view/main' }

function makeCtx() {
  const pending: Promise<unknown>[] = []
  return {
    pending,
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        pending.push(promise)
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext,
  }
}

function withCf(request: Request): Request {
  return Object.assign(request, { cf: { colo: 'SJC' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('claude-view-install-worker', () => {
  it('rejects non-GET/HEAD methods with 405 Method Not Allowed', async () => {
    const { ctx } = makeCtx()
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = await worker.fetch(
        new Request('https://get.claudeview.ai/install.sh', { method }),
        env,
        ctx,
      )
      expect(res.status).toBe(405)
      expect(res.headers.get('Allow')).toBe('GET, HEAD')
    }
  })

  it('normalizes cacheKey to GET and handles HEAD /install.sh without crashing caches.default.put', async () => {
    const putKeys: Request[] = []
    vi.stubGlobal('caches', {
      default: {
        match: vi.fn(async (key: Request) => {
          expect(key.method).toBe('GET')
          return undefined
        }),
        put: vi.fn(async (key: Request, _response: Response) => {
          if (key.method !== 'GET') throw new TypeError('Cannot cache non-GET request')
          putKeys.push(key)
        }),
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('#!/bin/sh\necho hi\n', { status: 200 })),
    )

    const { ctx, pending } = makeCtx()
    const headRes = await worker.fetch(
      withCf(new Request('https://get.claudeview.ai/install.sh', { method: 'HEAD' })),
      env,
      ctx,
    )
    await Promise.all(pending)

    expect(headRes.status).toBe(200)
    expect(await headRes.text()).toBe('')
    expect(headRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
    expect(putKeys).toHaveLength(1)
    expect(putKeys[0].method).toBe('GET')
  })

  it('returns cached GET response and empty body for HEAD on cache hit', async () => {
    vi.stubGlobal('caches', {
      default: {
        match: vi.fn(
          async () =>
            new Response('#!/bin/sh\necho cached\n', {
              status: 200,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }),
        ),
        put: vi.fn(),
      },
    })
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)

    const { ctx } = makeCtx()
    const getRes = await worker.fetch(new Request('https://get.claudeview.ai/install.sh'), env, ctx)
    expect(getRes.status).toBe(200)
    expect(await getRes.text()).toContain('echo cached')

    const headRes = await worker.fetch(
      new Request('https://get.claudeview.ai/install.sh', { method: 'HEAD' }),
      env,
      ctx,
    )
    expect(headRes.status).toBe(200)
    expect(await headRes.text()).toBe('')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('returns 502 on upstream fetch error or non-OK status without throwing', async () => {
    vi.stubGlobal('caches', {
      default: { match: vi.fn(async () => undefined), put: vi.fn() },
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { ctx } = makeCtx()

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('down', { status: 503 })),
    )
    const res503 = await worker.fetch(new Request('https://get.claudeview.ai/install.sh'), env, ctx)
    expect(res503.status).toBe(502)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('network timeout'))),
    )
    const resNet = await worker.fetch(new Request('https://get.claudeview.ai/install.sh'), env, ctx)
    expect(resNet.status).toBe(502)
  })

  it('absorbs cache.put errors without failing the response', async () => {
    vi.stubGlobal('caches', {
      default: {
        match: vi.fn(async () => undefined),
        put: vi.fn(async () => Promise.reject(new Error('cache unavailable'))),
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('#!/bin/sh\n', { status: 200 })),
    )
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { ctx, pending } = makeCtx()
    const res = await worker.fetch(
      withCf(new Request('https://get.claudeview.ai/install.sh')),
      env,
      ctx,
    )
    await Promise.all(pending)

    expect(res.status).toBe(200)
    expect(errSpy).toHaveBeenCalledWith('install_cache_put_failed', 'cache unavailable')
  })

  it('serves redirect on /, beacon on /ping, and 404 on unknown paths', async () => {
    const { ctx } = makeCtx()
    const rootRes = await worker.fetch(new Request('https://get.claudeview.ai/'), env, ctx)
    expect(rootRes.status).toBe(302)
    expect(rootRes.headers.get('Location')).toBe('https://github.com/tombelieber/claude-view')

    const pingRes = await worker.fetch(
      new Request('https://get.claudeview.ai/ping?source=npx&v=0.46.5'),
      env,
      ctx,
    )
    expect(pingRes.status).toBe(200)
    expect(pingRes.headers.get('X-Install-Source')).toBe('npx')

    const notFound = await worker.fetch(new Request('https://get.claudeview.ai/missing'), env, ctx)
    expect(notFound.status).toBe(404)
  })
})
