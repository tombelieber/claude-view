import { expect, test } from '@playwright/test'

test.describe('Chat V2 Takeover', () => {
  test('chat page renders without crashes', async ({ page }) => {
    // Basic smoke test: the chat page loads without crashing
    const errors: string[] = []
    page.on('pageerror', (err) => {
      errors.push(err.message)
    })

    await page.goto('/chat')
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(3000)

    // Sidebar should be visible
    const sidebar = page.locator('nav[aria-label="Chat history"]')
    await expect(sidebar).toBeVisible({ timeout: 10000 })

    // Dockview container should be visible
    const dockview = page.locator('.dockview-theme-cv')
    await expect(dockview).toBeVisible()

    // No page-crashing errors (ignore fetch/WS errors which are expected without sidecar)
    const fatalErrors = errors.filter(
      (e) =>
        !e.includes('fetch') &&
        !e.includes('WebSocket') &&
        !e.includes('ERR_CONNECTION') &&
        !e.includes('NetworkError') &&
        !e.includes('Failed to fetch'),
    )
    expect(fatalErrors).toHaveLength(0)

    await page.screenshot({ path: 'e2e/screenshots/chat-v2-takeover-smoke.png' })
  })

  test('new chat button opens a blank dock tab', async ({ page }) => {
    await page.goto('/chat')

    const dock = page.locator('.dockview-theme-cv')
    await expect(dock).toBeVisible()
    const blankTabs = dock.locator('.dv-tab').filter({ hasText: 'New Chat' })
    const before = await blankTabs.count()
    const sidebar = page.getByRole('navigation', { name: 'Chat history' })

    await sidebar.getByRole('button', { name: 'New Chat', exact: true }).click()

    await expect(blankTabs).toHaveCount(before + 1)
    await expect(page).toHaveURL(/\/chat\/?$/)

    await page.screenshot({ path: 'e2e/screenshots/chat-v2-new-chat.png' })
  })
})
