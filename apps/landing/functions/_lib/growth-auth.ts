/** High-entropy shared capability: access to aggregate counts only, no database credential. */
export async function authorizeGrowth(request: Request, secret?: string): Promise<boolean> {
  if (!secret || secret.length < 32) return false
  const supplied = request.headers.get('Authorization') ?? ''
  if (supplied.length > 512) return false
  const encoder = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(supplied)),
    crypto.subtle.digest('SHA-256', encoder.encode(`Bearer ${secret}`)),
  ])
  let difference = 0
  const expected = new Uint8Array(b)
  for (const [i, byte] of new Uint8Array(a).entries()) difference |= byte ^ expected[i]
  return difference === 0
}
