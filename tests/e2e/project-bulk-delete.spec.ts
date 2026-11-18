import { expect, test, type Page } from '@playwright/test'

async function createProject(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByPlaceholder('例如：2025 年秋季兽类监测').fill(name)
  await page.locator('.project-modal button[type="submit"]').click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await page.locator('.project-switcher').click()
  await expect(page.locator('.dashboard-page')).toBeVisible()
}

test('selects and deletes multiple projects without deleting unselected ones', async ({ page }) => {
  await page.goto('/')
  await createProject(page, 'Bulk A')
  await createProject(page, 'Bulk B')
  await createProject(page, 'Keep this project')

  const projectCards = page.locator('.project-grid .card-open')
  await expect(projectCards).toHaveCount(3)

  await page.getByRole('button', { name: '全选项目' }).click()
  await expect(page.getByRole('checkbox', { name: '选择项目 Bulk A' })).toBeChecked()
  await expect(page.getByRole('button', { name: '取消全选' })).toBeVisible()
  await page.getByRole('button', { name: '取消全选' }).click()

  await page.getByRole('checkbox', { name: '选择项目 Bulk A' }).check()
  await page.getByRole('checkbox', { name: '选择项目 Bulk B' }).check()
  const deleteButton = page.getByRole('button', { name: /删除所选/ })
  await expect(deleteButton).toContainText('2')

  let confirmationMessage = ''
  page.once('dialog', async (dialog) => {
    confirmationMessage = dialog.message()
    await dialog.accept()
  })
  await deleteButton.click()
  expect(confirmationMessage).toContain('2 个项目')

  await expect(projectCards).toHaveCount(1)
  await expect(page.getByRole('button', { name: '打开 Keep this project' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择项目 Bulk A' })).toHaveCount(0)
})
