import { expect, test } from '@playwright/test'

test('dashboard statistics open the corresponding filtered views', async ({ page }) => {
  await page.route('**/default-china.pmtiles', (route) => route.abort())
  await page.goto('/')
  await page.getByRole('button', { name: '浏览演示数据' }).click()

  const statCards = page.locator('.stats-grid .stat-card')
  const readStatCount = async (index: number) => Number(
    (await statCards.nth(index).locator('b').innerText()).replaceAll(',', ''),
  )
  await expect(statCards).toHaveCount(4)

  const totalCount = await readStatCount(0)
  await statCards.nth(0).click()
  await expect(page.getByRole('combobox', { name: '审核状态筛选' })).toHaveValue('all')
  await expect(page.locator('.review-view .heading-count')).toHaveText(String(totalCount))
  const pageSize = Number(await page.getByRole('spinbutton', { name: '每页影像数' }).inputValue())
  await expect(page.locator('.review-image-row')).toHaveCount(Math.min(totalCount, pageSize))

  await page.getByPlaceholder('搜索文件名、相机编号、物种…').fill('not-a-demo-image')
  await page.getByRole('button', { name: '项目概览' }).click()
  const reviewedCount = await readStatCount(1)
  await statCards.nth(1).click()
  await expect(page.getByRole('combobox', { name: '审核状态筛选' })).toHaveValue('reviewed')
  await expect(page.getByPlaceholder('搜索文件名、相机编号、物种…')).toHaveValue('')
  await expect(page.locator('.review-view .heading-count')).toHaveText(String(reviewedCount))
  const reviewedRows = page.locator('.review-image-row')
  await expect(reviewedRows).toHaveCount(reviewedCount)
  await expect(reviewedRows.locator('.status-reviewed')).toHaveCount(reviewedCount)
  await expect(reviewedRows.locator('.status-pending')).toHaveCount(0)

  await page.getByRole('button', { name: '项目概览' }).click()
  const pendingCount = await readStatCount(2)
  await statCards.nth(2).click()
  await expect(page.getByRole('combobox', { name: '审核状态筛选' })).toHaveValue('pending')
  await expect(page.locator('.review-view .heading-count')).toHaveText(String(pendingCount))
  const pendingRows = page.locator('.review-image-row')
  await expect(pendingRows).toHaveCount(pendingCount)
  await expect(pendingRows.locator('.status-pending')).toHaveCount(pendingCount)
  await expect(pendingRows.locator('.status-reviewed')).toHaveCount(0)

  await page.getByRole('button', { name: '项目概览' }).click()
  const siteCount = await readStatCount(3)
  await statCards.nth(3).click()
  await expect(page.getByRole('heading', { name: '位点地图' })).toBeVisible()
  await expect(page.locator('.site-list-panel .site-item')).toHaveCount(siteCount)
})
