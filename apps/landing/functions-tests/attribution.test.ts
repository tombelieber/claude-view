import { describe, expect, it } from 'vitest'
import { classifyAttribution, validateAttribution } from '../functions/_lib/attribution'

describe('waitlist submission attribution', () => {
  it('prefers a recognized UTM source over referrer', () => {
    expect(
      classifyAttribution({
        utm_source: 'Twitter',
        referrer: 'https://github.com/a?email=private@example.com',
      }),
    ).toEqual({ attribution_source: 'x', attribution_method: 'utm', referrer_domain: 'github.com' })
  })
  it('recognizes domain boundaries and strips personal URL details', () => {
    expect(classifyAttribution({ referrer: 'https://www.google.com/search?q=private' })).toEqual({
      attribution_source: 'google',
      attribution_method: 'referrer',
      referrer_domain: 'google.com',
    })
    expect(
      classifyAttribution({ referrer: 'https://github.com.attacker.test/' }).attribution_source,
    ).toBe('other')
  })
  it('keeps absent, internal and malformed referrers unknown', () => {
    for (const referrer of [
      '',
      'https://claudeview.ai/blog',
      'javascript:alert(1)',
      'http://localhost:1234',
      'https://user:secret@github.example/',
    ]) {
      expect(classifyAttribution({ referrer }).attribution_source).toBe('unknown')
    }
  })
  it('does not retain unrecognized UTM text or private hostnames', () => {
    expect(
      classifyAttribution({
        utm_source: 'someone@example.com',
        referrer: 'https://private.customer.test/',
      }),
    ).toEqual({ attribution_source: 'other', attribution_method: 'utm', referrer_domain: 'other' })
    expect(classifyAttribution({ utm_source: { unexpected: true } })).toEqual({
      attribution_source: 'unknown',
      attribution_method: 'unknown',
      referrer_domain: null,
    })
  })
})

describe('malformed optional attribution', () => {
  it.each([{ method: { toString: null } }, { method: [] }, { method: ['utm'] }])(
    'falls back to unknown rather than breaking signup for method %j',
    ({ method }) => {
      expect(
        validateAttribution({ attribution_source: 'github', attribution_method: method }),
      ).toEqual({
        attribution_source: 'unknown',
        attribution_method: 'unknown',
        referrer_domain: null,
      })
    },
  )
})
