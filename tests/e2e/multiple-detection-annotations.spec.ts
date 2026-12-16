import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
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

function parseCsvRow(line: string): string[] {
  const withoutBom = line.replace(/^\uFEFF/, '')
  return withoutBom.slice(1, -1).split('","').map((field) => field.replaceAll('""', '"'))
}

function parseTsvRows(content: string): string[][] {
  const withoutBom = content.replace(/^\uFEFF/, '').replace(/(?:\r?\n)+$/, '')
  return withoutBom.split(/\r?\n/).map((row) => row.split('\t'))
}

test('adds custom taxonomy and independently exports a missed species without a bounding box', async ({ page }, testInfo) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('Manual species')
  await page.locator('.project-modal select').first().selectOption('Z')
  await page.locator('.project-modal input[type="file"]').setInputFiles({
    name: 'sites.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('siteId,siteName,lon,lat,deploymentStart,deploymentEnd\nS1,Test site,104.1,30.7,2025-01-01T00:00:00Z,2025-12-31T23:59:59Z'),
  })
  await page.locator('.project-modal button[type="submit"]').click()
  await page.getByRole('button', { name: '影像审核' }).click()
  await page.locator('.review-view input[type="file"]').first().setInputFiles(
    resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg'),
  )
  await page.locator('.review-image-open').first().click()

  const trigger = page.locator('.species-section').getByRole('button', { name: '从分类名录选择 / 自建' })
  const picker = page.getByRole('dialog', { name: '物种分类名录' })
  const extra = page.locator('.review-extra')
  const metadata = page.locator('.review-metadata')
  await expect(page.locator('#notes')).toBeHidden()
  await expect(page.locator('#site-select')).toBeHidden()
  await expect(metadata.locator('summary')).toContainText('位点未选')
  await expect(page.getByLabel('推理服务地址')).toBeHidden()
  await page.locator('.detector-settings summary').click()
  await expect(page.getByLabel('推理服务地址')).toBeVisible()
  await page.locator('.detector-settings summary').click()
  await extra.locator('summary').click()
  await page.locator('#notes').fill('审核草稿')
  await extra.locator('summary').click()
  await expect(extra.locator('summary')).toContainText('已填：备注')
  await expect(page.locator('#notes')).toBeHidden()
  await extra.locator('summary').click()
  await expect(page.locator('#notes')).toHaveValue('审核草稿')
  await trigger.click()
  await expect(picker).toBeVisible()
  await expect(picker.getByLabel('搜索名录物种')).toBeFocused()
  await picker.getByRole('heading', { name: '物种分类名录' }).focus()
  await page.keyboard.press('d')
  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('待审核')
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(page.locator('#notes')).toHaveValue('审核草稿')
  await trigger.click()
  await picker.click({ position: { x: 5, y: 5 } })
  await expect(picker).toBeVisible()
  await page.mouse.click(10, 10)
  await expect(picker).toBeHidden()
  await trigger.click()
  await picker.locator('.taxonomy-field select').nth(0).selectOption('mammalia')
  await picker.locator('.taxonomy-field select').nth(1).selectOption('carnivora')
  await picker.locator('.taxonomy-field select').nth(2).selectOption('felidae')
  await picker.locator('.taxonomy-field select').nth(3).selectOption('panthera')
  await picker.getByLabel('搜索名录物种').fill('Panthera uncia')
  await picker.locator('.taxonomy-results button').first().click()
  await expect(picker).toBeHidden()
  await expect(page.locator('#scientific-name')).toHaveValue('Panthera uncia')

  await trigger.click()
  await picker.locator('.taxonomy-field select').nth(0).selectOption('')
  await picker.getByLabel('搜索名录物种').fill('')
  await picker.getByText('管理项目分类与物种').click()
  await picker.getByPlaceholder('新建纲名称').fill('自定义纲')
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put
    Reflect.set(window, 'restoreProjectPut', () => { IDBObjectStore.prototype.put = original })
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'projects') throw new Error('test storage failure')
      return original.apply(this, args)
    }
  })
  await picker.getByRole('button', { name: '添加分类' }).click()
  await expect(picker.getByRole('alert')).toContainText('项目保存失败')
  await page.evaluate(() => Reflect.get(window, 'restoreProjectPut')())
  await picker.getByRole('button', { name: '添加分类' }).click()
  await picker.getByPlaceholder('新建目名称').fill('自定义目')
  await picker.getByRole('button', { name: '添加分类' }).click()
  await picker.getByLabel('自建物种中文名').fill('测试物种')
  await picker.getByLabel('自建物种学名').fill('Testus example')
  await picker.getByRole('button', { name: '添加到当前分类' }).click()
  await picker.locator('.taxonomy-results').getByRole('button', { name: /^测试物种/ }).click()
  await expect(picker).toBeHidden()
  await expect(page.locator('#scientific-name')).toHaveValue('Testus example')
  await metadata.locator('summary').click()
  await page.getByLabel('相机编号').fill('CAM-1')
  await page.locator('#site-select').selectOption('S1')
  await page.getByLabel('拍摄时间').fill('')
  await expect(metadata.locator('summary')).toContainText('时间待填写')
  await page.getByLabel('拍摄时间').fill('2025-04-09T08:30:00')
  await metadata.locator('summary').click()
  await expect(metadata.locator('summary')).toContainText('CAM-1')
  await expect(metadata.locator('summary')).toContainText('Test site')
  await metadata.locator('summary').click()
  await expect(page.getByLabel('拍摄时间')).toHaveValue(/^2025-04-09T08:30(?::00)?$/)
  await page.getByRole('button', { name: /^保存 S/ }).click()
  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('已审核')

  const manual = page.locator('.manual-observations')
  await manual.locator('summary').first().click()
  await page.locator('#notes').fill('未保存草稿')
  await manual.getByText('添加补充物种', { exact: true }).click()
  await manual.getByRole('button', { name: '从分类名录选择 / 自建' }).click()
  await picker.getByLabel('搜索名录物种').fill('Sus scrofa')
  await picker.locator('.taxonomy-results button').first().click()
  await expect(picker).toBeHidden()
  await expect(manual.getByLabel('补充物种中文名')).toHaveValue('野猪')
  await expect(manual.getByLabel('补充物种学名')).toHaveValue('Sus scrofa')
  await expect(page.locator('#scientific-name')).toHaveValue('Testus example')
  await manual.getByLabel('补充物种数量').fill('2')
  await manual.locator('summary').first().click()
  await expect(manual.locator('summary').first()).toContainText('有未保存草稿')
  await manual.locator('summary').first().click()
  await expect(manual.getByLabel('补充物种数量')).toHaveValue('2')
  await manual.getByRole('button', { name: '保存补充物种' }).click()
  await expect(manual).toContainText('野猪 · 2')
  await manual.locator('summary').first().click()
  await expect(manual.locator('summary').first()).toContainText('已有 1 条')
  await manual.locator('summary').first().click()
  await expect(page.locator('#notes')).toHaveValue('未保存草稿')
  await manual.getByRole('button', { name: '编辑' }).click()
  await manual.getByLabel('补充物种数量').fill('')
  await manual.getByLabel('补充物种个体标记').fill('P01')
  await manual.getByRole('button', { name: '保存补充修改' }).click()
  await expect(manual).toContainText('数量未填写')
  await manual.getByRole('button', { name: '编辑' }).click()
  await expect(manual.getByLabel('补充物种数量')).toHaveValue('')
  await manual.getByLabel('补充物种数量').fill('3')
  await manual.getByRole('button', { name: '保存补充修改' }).click()
  await expect(manual).toContainText('野猪 · 3')
  await page.getByRole('button', { name: /^保存 S/ }).click()

  await page.route('http://127.0.0.1:8000/api/detect', async (route) => {
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Private-Network': 'true',
    }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
    return route.fulfill({ status: 200, headers, json: {
      detections: [{ bbox: [0.1, 0.1, 0.6, 0.6], category: 'animal', speciesNetConfidence: 0.9 }],
    } })
  })
  await page.locator('.detection-head button').click()
  await expect(page.locator('.stage-counter')).toHaveText('1 个检测目标')
  await expect(manual).toContainText('野猪 · 3')

  await page.getByRole('button', { name: '数据导出' }).click()
  const backup = JSON.parse((await saveDownload(page, () => page.locator('.backup-card button').click(), testInfo.outputPath('manual-backup.json'))).toString('utf8'))
  expect(backup.project.customTaxonomyPaths).toEqual([['自定义纲', '', '', ''], ['自定义纲', '自定义目', '', '']])
  expect(backup.project.customTaxa[0].scientificName).toBe('Testus example')
  expect(backup.images[0].manualObservations[0].count).toBe(3)
  expect(backup.images[0].manualObservations[0].individualId).toBe('P01')

  const camtrap = await JSZip.loadAsync(await saveDownload(page, () => page.locator('.export-featured button').click(), testInfo.outputPath('manual-camtrap.zip')))
  const rows = (await readZipEntry(camtrap, 'observations.csv')).trimEnd().split(/\r?\n/).map(parseCsvRow)
  expect(rows).toHaveLength(3)
  expect(rows.slice(1).map((row) => row[rows[0]!.indexOf('scientificName')])).toEqual(['Testus example', 'Sus scrofa'])
  expect(rows[1]![rows[0]!.indexOf('bboxX')]).toBe('0.1')
  expect(rows[2]![rows[0]!.indexOf('bboxX')]).toBe('')
  expect(new Set(rows.slice(1).map((row) => row[rows[0]!.indexOf('observationID')])).size).toBe(2)

  const dwca = await JSZip.loadAsync(await saveDownload(page, () => page.getByRole('button', { name: /导出 DwC-A/ }).click(), testInfo.outputPath('manual-dwca.zip')))
  const occurrences = parseTsvRows(await readZipEntry(dwca, 'occurrence.txt'))
  expect(occurrences).toHaveLength(3)
  expect(new Set(occurrences.slice(1).map((row) => row[occurrences[0]!.indexOf('occurrenceID')])).size).toBe(2)
  const workbook = await JSZip.loadAsync(await saveDownload(page, () => page.getByRole('button', { name: /导出台账/ }).click(), testInfo.outputPath('manual-workbook.xlsx')))
  const worksheet = await readZipEntry(workbook, 'xl/worksheets/sheet1.xml')
  expect(worksheet).toContain('Testus example')
  expect(worksheet).toContain('Sus scrofa')

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '打开 Manual species' }).click()
  await page.getByRole('button', { name: '影像审核' }).click()
  await page.locator('.review-image-open').first().click()
  await expect(page.locator('.review-extra > summary')).toContainText('已填：备注')
  await expect(page.locator('.review-extra > summary')).not.toContainText('标注人')
  await expect(page.locator('.manual-observations > summary')).toContainText('已有 1 条')
  await page.locator('.manual-observations > summary').click()
  await expect(page.locator('.manual-observations')).toContainText('野猪 · 3')
  await page.locator('.species-section').getByRole('button', { name: '从分类名录选择 / 自建' }).click()
  await picker.getByLabel('搜索名录物种').fill('Testus example')
  await expect(picker.locator('.taxonomy-results')).toContainText('测试物种')
  await picker.getByRole('button', { name: '关闭物种分类名录' }).click()
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('button', { name: '将整张影像标记为假触发' }).click()
  await expect(page.locator('.manual-observations')).toContainText('野猪 · 3')
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: '将整张影像标记为假触发' }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: /^保存 S/ }).click()
  await expect(page.locator('.manual-observations')).not.toContainText('野猪')
})

test('annotates multiple detections independently and exports one observation per target', async ({ page }, testInfo) => {
  const origin = 'http://127.0.0.1:4173'
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Private-Network': 'true',
  }
  await page.route('http://127.0.0.1:8000/api/detect', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 200, headers })
      return
    }
    await route.fulfill({
      status: 200,
      headers,
      contentType: 'application/json',
      body: JSON.stringify({
        detections: [
          {
            bbox: [0.05, 0.1, 0.4, 0.8],
            category: 'animal',
            speciesNetConfidence: 0.94,
            detectorConfidence: 0.98,
            speciesPrediction: {
              label: 'snow leopard',
              confidence: 0.94,
              scientificName: 'Panthera uncia',
              taxonRank: 'species',
              source: 'classifier',
            },
            speciesCandidates: [{
              label: 'leopard',
              confidence: 0.2,
              scientificName: 'Panthera pardus',
              taxonRank: 'species',
              source: 'classifier',
            }],
          },
          {
            bbox: [0.55, 0.15, 0.95, 0.85],
            category: 'animal',
            speciesNetConfidence: 0.91,
            detectorConfidence: 0.96,
            speciesPrediction: {
              label: 'wild boar',
              confidence: 0.91,
              scientificName: 'Sus scrofa',
              taxonRank: 'species',
              source: 'classifier',
            },
          },
        ],
      }),
    })
  })

  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('Multiple detections')
  await page.locator('.project-modal select').first().selectOption('Z')
  await page.locator('.project-modal input[type="file"]').setInputFiles({
    name: 'sites.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([
      'siteId,siteName,lon,lat,deploymentStart,deploymentEnd',
      'S1,Test site,104.1,30.7,2025-01-01T00:00:00Z,2025-12-31T23:59:59Z',
    ].join('\r\n')),
  })
  await page.locator('.project-modal button[type="submit"]').click()
  await page.getByRole('button', { name: '影像审核' }).click()
  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  await page.locator('.review-view input[type="file"]').first().setInputFiles(imagePath)
  await page.locator('.review-image-open').first().click()
  await page.locator('.detection-head button').click()

  const detectionRows = page.locator('.detection-review-item')
  await expect(detectionRows).toHaveCount(2)
  const overlayTargets = page.locator('.detection-overlay > g')
  await expect(overlayTargets).toHaveCount(2)
  await expect(overlayTargets.nth(0)).toHaveClass(/bbox-target-selected/)
  await expect(overlayTargets.nth(0).locator('.bbox-label')).toContainText('目标1')
  let predictionRows = page.locator('.species-predictions > .species-prediction-row')
  await expect(predictionRows).toHaveCount(1)
  await expect(page.locator('.species-predictions')).toContainText(/snow leopard/i)
  await expect(page.locator('.species-candidate-group > .species-prediction-row')).toBeHidden()
  await page.locator('.species-candidate-group > summary').click()
  await expect(page.locator('.species-candidate-group > .species-prediction-row')).toContainText(/leopard/i)
  await page.locator('.species-candidate-group').getByRole('button', { name: '填入标注' }).click()
  await expect(page.locator('#scientific-name')).toHaveValue('Panthera pardus')
  await page.locator('.species-candidate-group > summary').click()
  await predictionRows.getByRole('button', { name: '填入标注' }).click()
  await expect(detectionRows.nth(0)).toHaveClass(/selected/)
  await detectionRows.nth(0).click()
  await page.locator('.review-extra > summary').click()
  await page.locator('.review-metadata > summary').click()
  await page.locator('#taxon-name').fill('雪豹')
  await page.locator('#english-name').fill('snow leopard')
  await page.locator('#scientific-name').fill('Panthera uncia')
  await page.locator('#site-select').selectOption('S1')
  await page.locator('input[aria-label="拍摄时间"]').fill('2025-04-09T08:30:00')
  await detectionRows.nth(1).click()
  await expect(overlayTargets.nth(0)).not.toHaveClass(/bbox-target-selected/)
  await expect(overlayTargets.nth(1)).toHaveClass(/bbox-target-selected/)
  await expect(overlayTargets.nth(1).locator('.bbox-label')).toContainText('目标2')
  await expect(detectionRows.nth(0)).toContainText('未保存')
  await detectionRows.nth(0).click()
  await expect(page.locator('#english-name')).toHaveValue('snow leopard')
  await detectionRows.nth(1).click()
  predictionRows = page.locator('.species-predictions > .species-prediction-row')
  await expect(predictionRows).toHaveCount(1)
  await expect(page.locator('.species-predictions')).toContainText(/wild boar/i)
  await expect(page.locator('.species-predictions')).not.toContainText(/snow leopard/i)
  await predictionRows.getByRole('button', { name: '填入标注' }).click()
  await expect(detectionRows.nth(1)).toHaveClass(/selected/)
  await page.locator('#taxon-name').fill('野猪')
  await page.locator('#english-name').fill('wild boar')
  await page.locator('#scientific-name').fill('Sus scrofa')
  await page.getByRole('button', { name: /保存并下一张/ }).click()
  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('已审核')
  await expect(detectionRows.nth(0)).toContainText('已独立标注')
  await expect(detectionRows.nth(1)).toContainText('已独立标注')

  const exportDirectory = testInfo.outputPath('multi-detection-exports')
  await mkdir(exportDirectory, { recursive: true })
  await page.getByRole('button', { name: '数据导出' }).click()

  const backupBytes = await saveDownload(
    page,
    () => page.locator('.backup-card button').click(),
    join(exportDirectory, 'multi-backup.json'),
  )
  const backup = JSON.parse(backupBytes.toString('utf8'))
  expect(backup.images[0].annotation).toBeNull()
  expect(backup.images[0].detections.map((detection: { annotation?: { scientificName?: string } }) =>
    detection.annotation?.scientificName,
  )).toEqual(['Panthera uncia', 'Sus scrofa'])

  const camtrapBytes = await saveDownload(
    page,
    () => page.locator('.export-featured button').click(),
    join(exportDirectory, 'multi-camtrap-dp.zip'),
  )
  const camtrap = await JSZip.loadAsync(camtrapBytes)
  const camtrapRows = (await readZipEntry(camtrap, 'observations.csv'))
    .trimEnd()
    .split(/\r?\n/)
    .map(parseCsvRow)
  expect(camtrapRows).toHaveLength(3)
  const camtrapHeader = camtrapRows[0]!
  const camtrapData = camtrapRows.slice(1)
  expect(camtrapData.map((row) => row[camtrapHeader.indexOf('scientificName')])).toEqual([
    'Panthera uncia',
    'Sus scrofa',
  ])
  expect(new Set(camtrapData.map((row) => row[camtrapHeader.indexOf('observationID')])).size).toBe(2)
  expect(camtrapData[0]?.[camtrapHeader.indexOf('mediaID')]).toBe(
    camtrapData[1]?.[camtrapHeader.indexOf('mediaID')],
  )
  expect(camtrapData.map((row) => row[camtrapHeader.indexOf('bboxX')])).toEqual(['0.05', '0.55'])

  const dwcaBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出 DwC-A/ }).click(),
    join(exportDirectory, 'multi-dwca.zip'),
  )
  const dwca = await JSZip.loadAsync(dwcaBytes)
  const occurrences = parseTsvRows(await readZipEntry(dwca, 'occurrence.txt'))
  expect(occurrences).toHaveLength(3)
  const occurrenceHeader = occurrences[0]!
  const occurrenceData = occurrences.slice(1)
  const occurrenceIds = occurrenceData.map((row) => row[occurrenceHeader.indexOf('occurrenceID')])
  expect(new Set(occurrenceIds).size).toBe(2)
  expect(occurrenceData.map((row) => row[occurrenceHeader.indexOf('scientificName')])).toEqual([
    'Panthera uncia',
    'Sus scrofa',
  ])
  expect(occurrenceData[0]?.[occurrenceHeader.indexOf('occurrenceRemarks')]).not.toContain('bboxX=')
  const measurements = parseTsvRows(await readZipEntry(dwca, 'measurementOrFact.txt'))
  const measurementHeader = measurements[0]!
  const measurementData = measurements.slice(1)
  const boundingBoxes = measurementData.filter(
    (row) => row[measurementHeader.indexOf('measurementType')] === 'boundingBox',
  )
  expect(boundingBoxes).toHaveLength(2)
  const firstBoundingBox = JSON.parse(
    boundingBoxes[0]![measurementHeader.indexOf('measurementValue')]!,
  ) as number[]
  expect(firstBoundingBox[0]).toBeCloseTo(0.05)
  expect(firstBoundingBox[1]).toBeCloseTo(0.1)
  expect(firstBoundingBox[2]).toBeCloseTo(0.35)
  expect(firstBoundingBox[3]).toBeCloseTo(0.7)
  expect(measurementData.map((row) => row[measurementHeader.indexOf('measurementType')]))
    .toContain('detectionConfidence')
  expect(measurementData.map((row) => row[measurementHeader.indexOf('measurementType')]))
    .toContain('speciesNetConfidence')

  const multimedia = parseTsvRows(await readZipEntry(dwca, 'multimedia.txt'))
  expect(multimedia).toHaveLength(3)
  const multimediaHeader = multimedia[0]!
  expect(multimedia.slice(1).map((row) => row[multimediaHeader.indexOf('coreid')])).toEqual(occurrenceIds)
  expect(multimedia[1]?.[multimediaHeader.indexOf('identifier')]).toBe(
    multimedia[2]?.[multimediaHeader.indexOf('identifier')],
  )

  const workbookBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出台账/ }).click(),
    join(exportDirectory, 'multi-workbook.xlsx'),
  )
  const workbook = await JSZip.loadAsync(workbookBytes)
  const worksheet = await readZipEntry(workbook, 'xl/worksheets/sheet1.xml')
  expect(worksheet.match(/<row /g)).toHaveLength(3)
  expect(worksheet).toContain('雪豹')
  expect(worksheet).toContain('Panthera uncia')
  expect(worksheet).toContain('Sus scrofa')
})

test('omits single-target controls and excludes stale species names for person annotations', async ({ page }, testInfo) => {
  const origin = 'http://127.0.0.1:4173'
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Private-Network': 'true',
  }
  await page.route('http://127.0.0.1:8000/api/detect', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 200, headers })
      return
    }
    await route.fulfill({
      status: 200,
      headers,
      contentType: 'application/json',
      body: JSON.stringify({
        detections: [{
          bbox: [0.05, 0.1, 0.4, 0.8],
          category: 'animal',
          speciesNetConfidence: 0.94,
          detectorConfidence: 0.98,
          speciesPrediction: {
            label: 'snow leopard',
            confidence: 0.94,
            scientificName: 'Panthera uncia',
            taxonRank: 'species',
            source: 'classifier',
          },
        }],
      }),
    })
  })

  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('Single detection')
  await page.locator('.project-modal button[type="submit"]').click()
  await page.getByRole('button', { name: '影像审核' }).click()
  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  await page.locator('.review-view input[type="file"]').first().setInputFiles(imagePath)
  await page.locator('.review-image-open').first().click()
  await page.locator('.detection-head button').click()

  const overlayTarget = page.locator('.detection-overlay > g')
  await expect(overlayTarget).toHaveCount(1)
  await expect(overlayTarget).not.toHaveClass(/bbox-target-selected/)
  await expect(overlayTarget.locator('.bbox-label')).not.toContainText('目标1')
  await expect(page.locator('.detection-review-section')).toHaveCount(0)
  await expect(page.locator('.annotation-panel')).not.toContainText('目标 1')

  await page.locator('.review-extra > summary').click()
  await page.locator('#taxon-name').fill('雪豹')
  await page.locator('#english-name').fill('snow leopard')
  await page.locator('#scientific-name').fill('Panthera uncia')
  await page.getByRole('button', { name: /人员/ }).click()
  await page.locator('.action-save-later').click()
  await expect(page.locator('.annotation-panel .record-status')).toContainText('已审核')
  await page.getByRole('button', { name: '数据导出' }).click()

  const exportDirectory = testInfo.outputPath('single-person-exports')
  await mkdir(exportDirectory, { recursive: true })
  const camtrapBytes = await saveDownload(
    page,
    () => page.locator('.export-featured button').click(),
    join(exportDirectory, 'single-person-camtrap-dp.zip'),
  )
  const camtrap = await JSZip.loadAsync(camtrapBytes)
  const camtrapRows = (await readZipEntry(camtrap, 'observations.csv'))
    .trimEnd()
    .split(/\r?\n/)
    .map(parseCsvRow)
  expect(camtrapRows).toHaveLength(2)
  const camtrapHeader = camtrapRows[0]!
  const camtrapObservation = camtrapRows[1]!
  expect(camtrapObservation[camtrapHeader.indexOf('observationType')]).toBe('human')
  expect(camtrapObservation[camtrapHeader.indexOf('scientificName')]).toBe('')
  expect(camtrapObservation[camtrapHeader.indexOf('observationComments')]).not.toContain('English common name')

  const workbookBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出台账/ }).click(),
    join(exportDirectory, 'single-person-workbook.xlsx'),
  )
  const workbook = await JSZip.loadAsync(workbookBytes)
  const worksheet = await readZipEntry(workbook, 'xl/worksheets/sheet1.xml')
  expect(worksheet).not.toContain('Panthera uncia')
  expect(worksheet).not.toContain('snow leopard')
})

test('marks a false-positive target without excluding real targets from standard exports', async ({ page }, testInfo) => {
  const origin = 'http://127.0.0.1:4173'
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Private-Network': 'true',
  }
  await page.route('http://127.0.0.1:8000/api/detect', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 200, headers })
      return
    }
    await route.fulfill({
      status: 200,
      headers,
      contentType: 'application/json',
      body: JSON.stringify({
        detections: [
          {
            bbox: [0.05, 0.1, 0.4, 0.8],
            category: 'animal',
            speciesNetConfidence: 0.94,
            detectorConfidence: 0.98,
            speciesPrediction: {
              label: 'snow leopard',
              confidence: 0.94,
              scientificName: 'Panthera uncia',
              taxonRank: 'species',
              source: 'classifier',
            },
          },
          {
            bbox: [0.55, 0.15, 0.95, 0.85],
            category: 'animal',
            speciesNetConfidence: 0.91,
            detectorConfidence: 0.96,
            speciesPrediction: {
              label: 'wild boar',
              confidence: 0.91,
              scientificName: 'Sus scrofa',
              taxonRank: 'species',
              source: 'classifier',
            },
          },
        ],
      }),
    })
  })

  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('False detection review')
  await page.locator('.project-modal button[type="submit"]').click()
  await page.getByRole('button', { name: '影像审核' }).click()
  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  await page.locator('.review-view input[type="file"]').first().setInputFiles(imagePath)
  await page.locator('.review-image-open').first().click()
  await page.locator('.detection-head button').click()

  const detectionRows = page.locator('.detection-review-item')
  await expect(detectionRows).toHaveCount(2)
  await page.getByRole('button', { name: '当前目标误检' }).click()
  await expect(page.locator('.annotation-panel')).toContainText('只将当前检测框标记为误检')
  await expect(page.locator('.detection-overlay > g').nth(0).locator('.bbox-label')).not.toContainText('%')
  await expect(detectionRows.nth(0)).toContainText('未保存')
  await detectionRows.nth(1).click()
  await expect(detectionRows.nth(0)).toContainText('未保存')
  await page.locator('.review-extra > summary').click()
  await page.locator('#taxon-name').fill('野猪')
  await page.locator('#english-name').fill('wild boar')
  await page.locator('#scientific-name').fill('Sus scrofa')
  await page.locator('.action-save-later').click()
  await expect(detectionRows.nth(0)).toContainText('已标记误检')
  await expect(detectionRows.nth(1)).toContainText('已独立标注')
  await page.getByRole('button', { name: '数据导出' }).click()

  const exportDirectory = testInfo.outputPath('false-detection-exports')
  await mkdir(exportDirectory, { recursive: true })
  const backupBytes = await saveDownload(
    page,
    () => page.locator('.backup-card button').click(),
    join(exportDirectory, 'false-detection-backup.json'),
  )
  const backup = JSON.parse(backupBytes.toString('utf8'))
  expect(backup.images[0].annotation).toBeNull()
  expect(backup.images[0].detections.map((detection: { annotation?: { category?: string } }) =>
    detection.annotation?.category,
  )).toEqual(['false-trigger', 'animal'])

  const camtrapBytes = await saveDownload(
    page,
    () => page.locator('.export-featured button').click(),
    join(exportDirectory, 'false-detection-camtrap-dp.zip'),
  )
  const camtrap = await JSZip.loadAsync(camtrapBytes)
  const camtrapRows = (await readZipEntry(camtrap, 'observations.csv'))
    .trimEnd()
    .split(/\r?\n/)
    .map(parseCsvRow)
  expect(camtrapRows).toHaveLength(2)
  const camtrapHeader = camtrapRows[0]!
  const camtrapObservation = camtrapRows[1]!
  expect(camtrapObservation[camtrapHeader.indexOf('scientificName')]).toBe('Sus scrofa')
  expect(camtrapObservation[camtrapHeader.indexOf('bboxX')]).toBe('0.55')

  const dwcaBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出 DwC-A/ }).click(),
    join(exportDirectory, 'false-detection-dwca.zip'),
  )
  const dwca = await JSZip.loadAsync(dwcaBytes)
  const occurrences = parseTsvRows(await readZipEntry(dwca, 'occurrence.txt'))
  expect(occurrences).toHaveLength(2)
  const occurrenceHeader = occurrences[0]!
  const occurrence = occurrences[1]!
  expect(occurrence[occurrenceHeader.indexOf('scientificName')]).toBe('Sus scrofa')
  expect(occurrence[occurrenceHeader.indexOf('occurrenceRemarks')]).not.toContain('bboxX=')
  const measurements = parseTsvRows(await readZipEntry(dwca, 'measurementOrFact.txt'))
  const measurementHeader = measurements[0]!
  const falseTriggerBbox = measurements.slice(1).find(
    (row) => row[measurementHeader.indexOf('measurementType')] === 'boundingBox',
  )
  expect(falseTriggerBbox).toBeDefined()
  expect(JSON.parse(falseTriggerBbox![measurementHeader.indexOf('measurementValue')]!)[0])
    .toBeCloseTo(0.55)

  const workbookBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出台账/ }).click(),
    join(exportDirectory, 'false-detection-workbook.xlsx'),
  )
  const workbook = await JSZip.loadAsync(workbookBytes)
  const worksheet = await readZipEntry(workbook, 'xl/worksheets/sheet1.xml')
  expect(worksheet.match(/<row /g)).toHaveLength(3)
  expect(worksheet).toContain('假触发')
  expect(worksheet).toContain('Sus scrofa')
  expect(worksheet).not.toContain('Panthera uncia')
})

test('paginates the review list, stages high-confidence SpeciesNet labels, and deletes selected images', async ({ page }) => {
  const origin = 'http://127.0.0.1:4173'
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Private-Network': 'true',
  }
  await page.route('http://127.0.0.1:8000/api/detect', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 200, headers })
      return
    }
    await route.fulfill({
      status: 200,
      headers,
      contentType: 'application/json',
      body: JSON.stringify({
        detections: [
          {
            bbox: [0.1, 0.1, 0.45, 0.8],
            category: 'animal',
            speciesNetConfidence: 0.94,
            detectorConfidence: 0.98,
            speciesPrediction: {
              label: 'snow leopard',
              confidence: 0.94,
              scientificName: 'Panthera uncia',
              taxonRank: 'species',
              source: 'classifier',
            },
          },
          {
            bbox: [0.55, 0.1, 0.9, 0.8],
            category: 'animal',
            speciesNetConfidence: 0.92,
            detectorConfidence: 0.96,
            speciesPrediction: {
              label: 'wild boar',
              confidence: 0.92,
              scientificName: 'Sus scrofa',
              taxonRank: 'species',
              source: 'classifier',
            },
          },
        ],
      }),
    })
  })

  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('Review list workflow')
  await page.locator('.project-modal button[type="submit"]').click()
  await page.getByRole('button', { name: '影像审核' }).click()

  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  const imageBytes = await readFile(imagePath)
  const imageNames = Array.from({ length: 25 }, (_, index) => `reviewed-${String(index).padStart(2, '0')}.jpg`)
  await page.locator('.review-view input[type="file"]').first().setInputFiles(imageNames.map((name) => ({
    name,
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([imageBytes, Buffer.from(name)]),
  })))
  await expect(page.locator('.review-view .heading-count')).toHaveText('25')
  await expect(page.locator('.review-list-view')).toBeVisible()
  await expect(page.locator('.review-image-row')).toHaveCount(24)
  await expect(page.locator('.review-image-thumb img').first()).toHaveAttribute('src', /^blob:/)
  await expect(page.locator('.review-list-pagination')).toContainText('第 1 / 2 页')

  const pageNumberInput = page.getByLabel('页码')
  const pageSizeInput = page.getByLabel('每页影像数')
  await expect(pageNumberInput).toHaveValue('1')
  await expect(pageSizeInput).toHaveValue('20')
  await pageSizeInput.fill('10')
  await pageSizeInput.blur()
  await expect(page.locator('.review-image-row')).toHaveCount(10)
  await expect(page.locator('.review-list-pagination')).toContainText('第 1 / 3 页')
  await pageNumberInput.fill('3')
  await pageNumberInput.blur()
  await expect(page.locator('.review-image-row')).toHaveCount(5)
  await expect(page.locator('.review-image-open')).toContainText('reviewed-20.jpg')
  await pageSizeInput.fill('24')
  await pageSizeInput.blur()
  await expect(page.locator('.review-image-row')).toHaveCount(24)

  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.locator('.review-image-row')).toHaveCount(1)
  await expect(page.locator('.review-image-open')).toContainText('reviewed-24.jpg')
  await page.getByRole('button', { name: '上一页' }).click()

  await page.getByRole('checkbox', { name: `选择影像 ${imageNames[0]}` }).check()
  await page.getByRole('checkbox', { name: `选择影像 ${imageNames[1]}` }).check()
  await expect(page.locator('.review-list-selection-count')).toContainText('已选 2 张')
  await expect(page.getByRole('button', { name: '标记所选为空拍' })).toBeVisible()
  await expect(page.getByRole('button', { name: '修改所选备注' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '清除所选标注' })).toHaveCount(0)
  await page.getByRole('button', { name: '检测所选' }).click()
  await expect(page.locator('.detection-progress')).toHaveCount(0)
  await expect(page.locator('.review-image-row').filter({ hasText: imageNames[0] })).toContainText('2 个检测目标')
  await expect(page.locator('.review-image-row').filter({ hasText: imageNames[1] })).toContainText('2 个检测目标')
  await expect(page.locator('.review-image-row').filter({ hasText: imageNames[0] }).locator('.review-image-summary')).toHaveText('雪豹 · 野猪')

  await page.locator('.review-image-row').filter({ hasText: imageNames[0] }).locator('.review-image-open').click()
  await page.locator('.review-extra > summary').click()
  await expect(page.locator('#taxon-name')).toHaveValue('雪豹')
  await expect(page.locator('#english-name')).toHaveValue('Snow leopard')
  await expect(page.locator('#scientific-name')).toHaveValue('Panthera uncia')
  const targetRows = page.locator('.detection-review-item')
  await expect(targetRows).toHaveCount(2)
  await expect(targetRows.nth(0)).toContainText('待人工审核')
  await expect(targetRows.nth(1)).toContainText('待人工审核')
  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('待审核')
  await page.locator('.action-save-later').click()
  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('待审核')
  await expect(targetRows.nth(0)).toContainText('已独立标注')
  await expect(targetRows.nth(1)).toContainText('待人工审核')
  await targetRows.nth(1).click()
  await expect(page.locator('#taxon-name')).toHaveValue('野猪')
  await expect(page.locator('#scientific-name')).toHaveValue('Sus scrofa')
  await page.locator('.action-save-later').click()
  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('已审核')
  await expect(page.getByRole('button', { name: '← 返回照片墙' })).toBeVisible()
  await page.getByRole('button', { name: '← 返回照片墙' }).click()
  await expect(page.locator('.review-list-view')).toBeVisible()
  await page.locator('.review-image-row').filter({ hasText: imageNames[0] }).locator('.review-image-open').click()
  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('已审核')

  await page.getByRole('button', { name: '← 返回照片墙' }).click()
  await page.getByRole('checkbox', { name: `选择影像 ${imageNames[1]}` }).uncheck()
  await expect(page.locator('.review-list-selection-count')).toContainText('已选 1 张')
  await expect(page.getByRole('button', { name: '修改所选备注' })).toBeVisible()
  await expect(page.getByRole('button', { name: '清除所选标注' })).toBeVisible()

  const falseTriggerDialog = page.waitForEvent('dialog').then((dialog) => dialog.accept())
  await page.getByRole('button', { name: '标记所选为空拍' }).click()
  await falseTriggerDialog
  await expect(page.locator('.review-image-row').filter({ hasText: imageNames[0] })).toContainText('已审核')
  await expect(page.locator('.review-image-row').filter({ hasText: imageNames[1] })).toContainText('待审核')

  const notesDialog = page.waitForEvent('dialog').then((dialog) => dialog.accept('批量检查备注'))
  await page.getByRole('button', { name: '修改所选备注' }).click()
  await notesDialog
  const clearDialog = page.waitForEvent('dialog').then((dialog) => dialog.accept())
  await page.getByRole('button', { name: '清除所选标注' }).click()
  await clearDialog
  await expect(page.locator('.review-image-row').filter({ hasText: imageNames[0] })).toContainText('待审核')

  const deleteDialog = page.waitForEvent('dialog').then((dialog) => dialog.accept())
  await page.getByRole('button', { name: '删除所选' }).click()
  await deleteDialog
  await expect(page.locator('.review-view .heading-count')).toHaveText('24')
  await expect(page.locator('.review-image-row')).toHaveCount(24)
  await expect(page.locator('.review-image-row').filter({ hasText: imageNames[0] })).toHaveCount(0)
  expect((await readFile(imagePath)).byteLength).toBeGreaterThan(0)
})

test('exports all 17 reviewed images with format-specific counts and readable UTF-8 fields', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('17-image export check')
  await page.locator('.project-modal select').first().selectOption('Z')
  await page.locator('.project-modal input[type="file"]').setInputFiles({
    name: 'sites.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([
      'siteId,siteName,lon,lat,deploymentStart,deploymentEnd',
      'S1,测试位点,104.1,30.7,2025-01-01T00:00:00Z,2025-12-31T23:59:59Z',
    ].join('\r\n')),
  })
  await page.locator('.project-modal button[type="submit"]').click()
  await page.getByRole('button', { name: '影像审核' }).click()

  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  const imageBytes = await readFile(imagePath)
  const imageNames = Array.from({ length: 17 }, (_, index) => `reviewed-${String(index).padStart(2, '0')}.jpg`)
  await page.locator('.review-view input[type="file"]').first().setInputFiles(imageNames.map((name) => ({
    name,
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([imageBytes, Buffer.from(name)]),
  })))
  await expect(page.locator('.review-view .heading-count')).toHaveText('17')
  await page.locator('.review-image-open').first().click()
  await page.locator('.review-metadata > summary').click()
  await page.locator('.review-extra > summary').click()

  for (let index = 0; index < imageNames.length; index += 1) {
    await page.locator('#site-select').selectOption('S1')
    await page.locator('#annotator').fill(index === 0 ? '' : '调查员')
    await page.locator('input[aria-label="拍摄时间"]').fill(`2025-04-09T08:${String(index).padStart(2, '0')}:00`)
    if (index < 12) {
      await page.locator('#taxon-name').fill('雪豹')
      await page.locator('#english-name').fill('snow leopard')
      await page.locator('#scientific-name').fill('Panthera uncia')
      await page.locator('#notes').fill('审核备注')
    } else if (index < 14) {
      await page.locator('.category-grid').getByRole('button', { name: /人员/ }).click()
    } else {
      await page.locator('.category-grid').getByRole('button', { name: /整张影像假触发/ }).click()
    }

    if (index < imageNames.length - 1) {
      await page.getByRole('button', { name: /保存并下一张/ }).click()
      await expect(page.locator('.image-caption b')).toHaveText(imageNames[index + 1]!)
    } else {
      await page.locator('.action-save-later').click()
      await expect(page.locator('.annotation-panel-header .record-status')).toContainText('已审核')
    }
  }

  await expect(page.locator('.annotation-panel-header .record-status')).toContainText('已审核')
  await page.getByRole('button', { name: '数据导出' }).click()
  await expect(page.locator('.export-summary')).toContainText('17 张已审核影像')

  const exportDirectory = testInfo.outputPath('17-image-exports')
  await mkdir(exportDirectory, { recursive: true })
  const camtrapBytes = await saveDownload(
    page,
    () => page.locator('.export-featured button').click(),
    join(exportDirectory, '17-images-camtrap-dp.zip'),
  )
  const camtrap = await JSZip.loadAsync(camtrapBytes)
  const mediaText = await readZipEntry(camtrap, 'media.csv')
  const deploymentText = await readZipEntry(camtrap, 'deployments.csv')
  const observationText = await readZipEntry(camtrap, 'observations.csv')
  expect(mediaText.startsWith('\uFEFF')).toBe(true)
  expect(deploymentText.startsWith('\uFEFF')).toBe(true)
  expect(observationText.startsWith('\uFEFF')).toBe(true)
  expect(deploymentText).toContain('测试位点')
  expect(parseCsvRow(mediaText.split(/\r?\n/)[0]!).at(0)).toBe('mediaID')
  expect(mediaText.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/)).toHaveLength(18)
  const observationRows = observationText.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/).map(parseCsvRow)
  expect(observationRows).toHaveLength(18)
  const classifiedByIndex = observationRows[0]!.indexOf('classifiedBy')
  const classifiedByValues = observationRows.slice(1).map((row) => row[classifiedByIndex])
  expect(classifiedByValues).toContain('')
  expect(classifiedByValues).toContain('调查员')
  const observationTypeIndex = observationRows[0]!.indexOf('observationType')
  expect(observationRows.slice(1).filter((row) => row[observationTypeIndex] === 'blank')).toHaveLength(3)

  const dwcaBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出 DwC-A/ }).click(),
    join(exportDirectory, '17-images-dwca.zip'),
  )
  const dwca = await JSZip.loadAsync(dwcaBytes)
  const occurrenceText = await readZipEntry(dwca, 'occurrence.txt')
  const multimediaText = await readZipEntry(dwca, 'multimedia.txt')
  expect(occurrenceText.startsWith('\uFEFF')).toBe(true)
  expect(multimediaText.startsWith('\uFEFF')).toBe(true)
  expect(occurrenceText).toContain('雪豹')
  const occurrenceRows = parseTsvRows(occurrenceText)
  expect(occurrenceRows).toHaveLength(13)
  expect(parseTsvRows(multimediaText)).toHaveLength(13)
  const identifiedByIndex = occurrenceRows[0]!.indexOf('identifiedBy')
  const identifiedByValues = occurrenceRows.slice(1).map((row) => row[identifiedByIndex])
  expect(identifiedByValues).toContain('')
  expect(identifiedByValues).toContain('调查员')

  const workbookBytes = await saveDownload(
    page,
    () => page.getByRole('button', { name: /导出台账/ }).click(),
    join(exportDirectory, '17-images-workbook.xlsx'),
  )
  const workbook = await JSZip.loadAsync(workbookBytes)
  const worksheet = await readZipEntry(workbook, 'xl/worksheets/sheet1.xml')
  expect(worksheet.match(/<row /g)).toHaveLength(18)
  expect(worksheet).toContain('雪豹')
  expect(worksheet).toContain('测试位点')
  expect(worksheet).toContain('审核备注')
})

test('warns about missing Camtrap DP requirements but allows export', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.getByRole('button', { name: '＋ 新建项目' }).first().click()
  await page.getByLabel('项目名称').fill('Missing Camtrap fields')
  await page.locator('.project-modal input[type="file"]').setInputFiles({
    name: 'sites.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([
      'siteId,siteName,lon,lat',
      'S1,Test site,104.1,30.7',
    ].join('\r\n')),
  })
  await page.locator('.project-modal button[type="submit"]').click()
  await page.getByRole('button', { name: '影像审核' }).click()
  const imagePath = resolve('test-data/camera-traps/58ef6ec8-23d2-11e8-a6a3-ec086b02610b.jpg')
  await page.locator('.review-view input[type="file"]').first().setInputFiles(imagePath)
  await page.locator('.review-image-open').first().click()
  await page.locator('.review-metadata > summary').click()
  await page.locator('#site-select').selectOption('S1')
  await page.locator('input[aria-label="拍摄时间"]').fill('')
  await page.locator('#taxon-name').fill('雪豹')
  await page.locator('#scientific-name').fill('Panthera uncia')
  await page.locator('.action-save-later').click()

  await page.getByRole('button', { name: '数据导出' }).click()
  await expect(page.locator('.export-warning').filter({ hasText: '必填信息缺失或无效' }))
    .toContainText('必填信息缺失或无效')
  const camtrapButton = page.locator('.export-featured button')
  await expect(camtrapButton).toBeEnabled()
  const archiveBytes = await saveDownload(
    page,
    () => camtrapButton.click(),
    testInfo.outputPath('missing-required-fields-camtrap-dp.zip'),
  )
  expect(archiveBytes.byteLength).toBeGreaterThan(0)
})
