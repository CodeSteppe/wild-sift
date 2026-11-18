import { expect, test } from '@playwright/test'

test('creates a project and exercises the map control toolbar', async ({ page }) => {
  await page.route('**/default-china.pmtiles', (route) => route.abort())
  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByPlaceholder('例如：2025 年秋季兽类监测').fill('E2E Survey')
  const yearField = page.locator('.project-modal input[type="number"]')
  await yearField.fill('')
  await page.locator('.project-modal button[type="submit"]').click()
  await expect(page.getByRole('alert')).toContainText('调查年份')
  await yearField.fill('2025')
  await page.locator('.project-modal button[type="submit"]').click()
  await expect(page.getByRole('heading', { name: 'E2E Survey' })).toBeVisible()

  await page.getByRole('button', { name: '位点地图' }).click()
  const toolbar = page.getByRole('toolbar', { name: '地图控制' })
  const controls = toolbar.getByRole('button')
  await expect(controls).toHaveCount(4)
  await expect(page.locator('.maplibregl-map')).toBeVisible()

  const dimensions = await controls.evaluateAll((buttons) =>
    buttons.map((button) => [getComputedStyle(button).width, getComputedStyle(button).height]))
  expect(dimensions).toEqual(Array.from({ length: 4 }, () => ['32px', '32px']))

  await controls.nth(0).click()
  await controls.nth(1).click()
  await controls.nth(2).click()

  const fullscreenEnabled = await page.evaluate(() => document.fullscreenEnabled)
  test.skip(!fullscreenEnabled, 'Fullscreen API is not enabled in this browser')
  await page.getByRole('button', { name: '地图全屏' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  await page.getByRole('button', { name: '退出地图全屏' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false)
})
