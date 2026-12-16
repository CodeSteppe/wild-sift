import { mkdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import JSZip from 'jszip'

async function saveDownload(page: Page, action: () => Promise<void>, destination: string): Promise<Buffer> {
  const [download] = await Promise.all([page.waitForEvent('download'), action()])
  await download.saveAs(destination)
  return readFile(destination)
}

async function readZipEntry(archive: JSZip, name: string): Promise<string> {
  const entry = archive.file(name)
  if (!entry) throw new Error(`Missing archive entry: ${name}`)
  return entry.async('string')
}

function parseTsvRows(content: string): string[][] {
  const withoutBom = content.replace(/^\uFEFF/, '').replace(/(?:\r?\n)+$/, '')
  return withoutBom.split(/\r?\n/).map((row) => row.split('\t'))
}

async function parseXml(page: Page, source: string): Promise<{ errors: number; rootName: string | null; namespace: string | null }> {
  return page.evaluate((xml) => {
    const document = new DOMParser().parseFromString(xml, 'application/xml')
    return {
      errors: document.getElementsByTagName('parsererror').length,
      rootName: document.documentElement?.localName ?? null,
      namespace: document.documentElement?.namespaceURI ?? null,
    }
  }, source)
}

test('creates a project and exercises the map control toolbar', async ({ page }) => {
  await page.route('**/default-china.pmtiles', (route) => route.abort())
  await page.goto('/')
  const heroActions = page.locator('.welcome-row .hero-actions')
  await expect(heroActions.getByRole('button', { name: /新建项目/ })).toBeVisible()
  await expect(heroActions.getByRole('button', { name: /导入项目备份/ })).toBeVisible()
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('E2E Survey')
  const yearField = page.locator('.project-modal input[type="number"]')
  await yearField.fill('')
  await page.locator('.project-modal button[type="submit"]').click()
  await expect(page.getByRole('alert')).toContainText('调查年份')
  await yearField.fill('2025')
  await page.locator('.project-modal button[type="submit"]').click()
  await expect(page.getByRole('heading', { name: 'E2E Survey' })).toBeVisible()

  await page.getByRole('button', { name: '项目导出设置' }).click()
  await page.getByLabel('数据许可证').selectOption('not-public')
  await page.locator('.timezone-settings-modal button[type="submit"]').click()
  await expect(page.locator('.project-meta-strip')).toContainText('不公开')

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

test('imports, annotates, replaces from backup, and exports valid data packages', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('Export validation')
  await page.getByLabel('数据许可证').selectOption('CC-BY-4.0')
  await page.getByLabel('影像许可证').selectOption('CC0-1.0')
  await page.locator('.project-modal select').first().selectOption('Z')
  await page.locator('.project-modal input[type="file"]').setInputFiles({
    name: 'sites.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([
      'siteId,siteName,lon,lat,habitat,deploymentStart,deploymentEnd',
      'S1,Test site,104.1,30.7,Forest,2025-01-01T00:00:00Z,2025-12-31T23:59:59Z',
    ].join('\r\n')),
  })
  await expect(page.locator('.site-import-row')).toContainText('已载入 1 个位点')
  await page.locator('.project-modal button[type="submit"]').click()
  await expect(page.getByRole('heading', { name: 'Export validation' })).toBeVisible()

  await page.getByRole('button', { name: '影像审核' }).click()
  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  await page.locator('.review-view input[type="file"]').first().setInputFiles(imagePath)
  await expect(page.locator('.review-view .heading-count')).toHaveText('1')
  await page.locator('.review-image-open').first().click()
  await page.locator('.review-metadata > summary').click()
  await page.locator('.review-extra > summary').click()
  expect(await page.locator('#taxon-name').getAttribute('list')).toBeNull()
  await page.locator('#taxon-name').fill('圆鼻巨蜥')
  await page.locator('#site-select').selectOption('S1')
  await page.locator('#taxon-name').fill('Bobcat')
  await page.locator('#english-name').fill('bobcat')
  await page.locator('#scientific-name').fill('Lynx rufus')
  await page.locator('input[aria-label="拍摄时间"]').fill('2025-04-09T08:30:00')
  await page.locator('.action-save-later').click()
  await expect(page.locator('.annotation-panel .record-status')).toContainText('已审核')

  const exportDirectory = testInfo.outputPath('exports')
  await mkdir(exportDirectory, { recursive: true })
  await page.getByRole('button', { name: '数据导出' }).click()
  const backupPath = join(exportDirectory, 'backup.json')
  const backupBytes = await saveDownload(
    page,
    () => page.locator('.backup-card button').click(),
    backupPath,
  )
  const backup = JSON.parse(backupBytes.toString('utf8'))
  expect(backup.images).toHaveLength(1)
  expect(backup.project.dataLicense).toBe('CC-BY-4.0')
  expect(backup.project.mediaLicense).toBe('CC0-1.0')
  expect(backup.images[0]).not.toHaveProperty('localFilePath')

  await page.getByRole('button', { name: '影像审核' }).click()
  const imageBytes = await readFile(imagePath)
  await page.locator('.review-view input[type="file"]').first().setInputFiles({
    name: 'CAM01_20250410090000.JPG',
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([imageBytes, Buffer.from('second-image-content')]),
  })
  await expect(page.locator('.review-view .heading-count')).toHaveText('2')
  await page.locator('input[accept=".json,application/json"]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: backupBytes,
  })
  await expect(page.getByRole('status')).toContainText('项目备份已恢复')
  await expect(page.locator('.stats-grid .stat-card').first().locator('b')).toHaveText('1')

  await page.getByRole('button', { name: '数据导出' }).click()
  const camtrapPath = join(exportDirectory, 'camtrap-dp.zip')
  const camtrapBytes = await saveDownload(
    page,
    () => page.locator('.export-featured button').click(),
    camtrapPath,
  )
  const camtrapArchive = await JSZip.loadAsync(camtrapBytes)
  const dataPackage = JSON.parse(await readZipEntry(camtrapArchive, 'datapackage.json'))
  expect(dataPackage.profile).toContain('/1.0.2/camtrap-dp-profile.json')
  expect(dataPackage.licenses).toEqual([
    {
      name: 'CC-BY-4.0',
      path: 'https://creativecommons.org/licenses/by/4.0/',
      title: 'Creative Commons Attribution 4.0 International',
      scope: 'data',
    },
    {
      name: 'CC0-1.0',
      path: 'https://creativecommons.org/publicdomain/zero/1.0/',
      title: 'CC0 1.0 Universal',
      scope: 'media',
    },
  ])
  expect(dataPackage.taxonomic).toEqual([{ scientificName: 'Lynx rufus', kingdom: 'Animalia' }])
  expect(dataPackage.resources.map((resource: { path: string }) => resource.path)).toEqual([
    'deployments.csv',
    'media.csv',
    'observations.csv',
  ])
  expect((await readZipEntry(camtrapArchive, 'observations.csv')).split('\r\n')).toHaveLength(2)

  const dwcaPath = join(exportDirectory, 'dwca.zip')
  const dwcaBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出 DwC-A/ }).click(),
    dwcaPath,
  )
  const dwcaArchive = await JSZip.loadAsync(dwcaBytes)
  const metaXml = await readZipEntry(dwcaArchive, 'meta.xml')
  const meta = await parseXml(page, metaXml)
  expect(meta).toEqual({
    errors: 0,
    rootName: 'archive',
    namespace: 'http://rs.tdwg.org/dwc/text/',
  })
  const occurrenceRows = parseTsvRows(await readZipEntry(dwcaArchive, 'occurrence.txt'))
  expect(occurrenceRows).toHaveLength(2)
  const occurrenceColumns = occurrenceRows[0]
  const occurrence = occurrenceRows[1]
  expect(occurrence[occurrenceColumns.indexOf('basisOfRecord')]).toBe('MachineObservation')
  expect(occurrence[occurrenceColumns.indexOf('license')]).toBe('https://creativecommons.org/licenses/by/4.0/')
  const multimediaRows = parseTsvRows(await readZipEntry(dwcaArchive, 'multimedia.txt'))
  expect(multimediaRows[1][0]).toBe(occurrence[occurrenceColumns.indexOf('occurrenceID')])
  expect(multimediaRows[1][multimediaRows[0].indexOf('license')])
    .toBe('https://creativecommons.org/publicdomain/zero/1.0/')
  const measurementRows = parseTsvRows(await readZipEntry(dwcaArchive, 'measurementOrFact.txt'))
  expect(measurementRows).toHaveLength(1)
  expect(metaXml).toContain('rowType="http://rs.tdwg.org/dwc/terms/MeasurementOrFact"')

  const workbookPath = join(exportDirectory, 'workbook.xlsx')
  const workbookBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出台账/ }).click(),
    workbookPath,
  )
  const workbookArchive = await JSZip.loadAsync(workbookBytes)
  for (const xmlPath of [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/worksheets/sheet1.xml',
  ]) {
    const parsedXml = await parseXml(page, await readZipEntry(workbookArchive, xmlPath))
    expect(parsedXml.errors, xmlPath).toBe(0)
  }
  const workbookXml = await readZipEntry(workbookArchive, 'xl/workbook.xml')
  expect(workbookXml).toContain('name="调查台账"')
  expect(await readZipEntry(workbookArchive, 'xl/worksheets/sheet1.xml')).toContain('Bobcat')
})
