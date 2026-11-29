import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

test('project-level quality issues navigate to timezone settings and their site', async ({ page }) => {
  await page.route('**/default-china.pmtiles', (route) => route.abort())
  await page.goto('/')
  await page.locator('.welcome-row .hero-actions button').first().click()
  await page.getByLabel('项目名称').fill('Quality issue navigation')
  await page.locator('.project-modal input[type="file"]').setInputFiles({
    name: 'sites.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([
      'siteId,siteName,lon,lat,habitat,deploymentStart,deploymentEnd',
      'S1,S1 missing deployment,104.1,30.7,Forest,,',
      'S2,S2 local timestamps,104.2,30.8,Forest,2025-01-01T00:00:00,2025-02-01T00:00:00',
    ].join('\r\n')),
  })
  await page.locator('.project-modal button[type="submit"]').click()
  await page.locator('.main-nav button').nth(3).click()

  const timezoneIssue = page.locator('.issue-row').filter({ hasText: '项目未设置相机时区' })
  await timezoneIssue.click()
  const timezoneModal = page.locator('.timezone-settings-modal')
  await expect(timezoneModal).toBeVisible()
  await timezoneModal.locator('input').fill('+08:00')
  await timezoneModal.locator('button[type="submit"]').click()
  await expect(timezoneIssue).toHaveCount(0)

  await page.locator('.issue-row').filter({ hasText: 'S1 missing deployment' }).click()
  await expect(page.locator('.map-page h1')).toBeVisible()
  await expect(page.locator('.site-item-active')).toContainText('S1')
})

test('record-level quality issues open the image even when current filters hide it', async ({ page }) => {
  await page.goto('/')
  await page.locator('.welcome-row .hero-actions button').first().click()
  await page.getByLabel('项目名称').fill('Record issue navigation')
  await page.locator('.project-modal button[type="submit"]').click()
  await page.locator('.main-nav button').nth(1).click()
  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  await page.locator('.review-view input[type="file"]').first().setInputFiles({
    name: 'unparsed.jpg',
    mimeType: 'image/jpeg',
    buffer: await readFile(imagePath),
  })

  await page.locator('.filter-toolbar select').first().selectOption('reviewed')
  await page.locator('.main-nav button').nth(3).click()
  await page.locator('.issue-row').filter({ hasText: 'unparsed.jpg 缺少相机编号' }).click()

  await expect(page.locator('.filter-toolbar select').first()).toHaveValue('all')
  await expect(page.locator('.image-caption b')).toHaveText('unparsed.jpg')
})

test('detection action is scoped to pending filtered images and disables when none remain', async ({ page }) => {
  await page.goto('/')
  await page.locator('.welcome-row .hero-actions button').nth(2).click()
  await page.locator('.stats-grid .stat-card').first().waitFor()
  await page.locator('.main-nav button').nth(1).click()

  const statusFilter = page.locator('.filter-toolbar select').first()
  const detectionButton = page.locator('.review-tools button').nth(2)
  await statusFilter.selectOption('reviewed')
  await expect(detectionButton).toBeDisabled()
  await expect(detectionButton).toContainText('0')

  await statusFilter.selectOption('pending')
  const pendingCount = Number(await page.locator('.review-view .heading-count').textContent())
  await expect(detectionButton).toBeEnabled()
  await expect(detectionButton).toContainText(String(pendingCount))
})
