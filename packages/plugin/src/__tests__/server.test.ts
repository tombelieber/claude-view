import { describe, expect, it } from 'bun:test'
import { createServer, TOOL_COUNT } from '../server.js'

describe('createServer', () => {
  it('creates an MCP server instance', () => {
    const server = createServer()
    expect(server).toBeDefined()
  })

  it('exports correct tool count (hand-written + generated)', () => {
    expect(TOOL_COUNT).toBeGreaterThanOrEqual(80)
  })
})
