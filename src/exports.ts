import JSZip from 'jszip'
import { hasTimezoneSuffix, isValidIsoDateTime, isValidTimezoneOffset } from './parsing'
import type { ImageRecord, Project } from './types'

const csv = (rows: Record<string, unknown>[], columns: string[]) => {
  const quote = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`
  return [columns.map(quote).join(','), ...rows.map((row) => columns.map((column) => quote(row[column])).join(','))].join('\r\n')
}

const tsv = (rows: Record<string, unknown>[], columns: string[]) => {
  const clean = (value: unknown) => String(value ?? '').replaceAll('\t', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
  return [columns.join('\t'), ...rows.map((row) => columns.map((column) => clean(row[column])).join('\t'))].join('\r\n')
}

function annotationRemarks(notes: string | undefined, englishName: string | undefined): string {
  return [
    notes?.trim(),
    englishName?.trim() ? `English common name: ${englishName.trim()}` : undefined,
  ].filter((value): value is string => Boolean(value)).join('; ')
}

function getVerifiedRows(project: Project, images: ImageRecord[]) {
  return images.filter((image) => image.annotation?.verified).map((image) => {
    const site = project.sites.find((item) => item.siteId === image.siteId)
    const annotation = image.annotation!
    return { image, site, annotation }
  })
}

export async function exportWorkbook(project: Project, images: ImageRecord[]): Promise<void> {
  const rows: Record<string, unknown>[] = getVerifiedRows(project, images).map(({ image, site, annotation }) => ({
    相机编号: image.cameraId || '',
    位点: site?.siteName || image.siteId || '',
    经度: site?.lon ?? '',
    纬度: site?.lat ?? '',
    拍摄时间: image.captureTime || '',
    物种中文名: annotation.taxonName || '',
    物种英文名: annotation.englishName || '',
    学名: annotation.scientificName || '',
    数量: annotation.count ?? '',
    判定类型: annotation.isFalseTrigger ? '假触发' : annotation.category,
    标注人: annotation.annotatedBy,
    备注: annotation.notes || '',
    文件名: image.fileName,
  }))
  const columns = Object.keys(rows[0] ?? {
    相机编号: '', 位点: '', 经度: '', 纬度: '', 拍摄时间: '', 物种中文名: '', 物种英文名: '',
    学名: '', 数量: '', 判定类型: '', 标注人: '', 备注: '', 文件名: '',
  })
  const sheetRows = [columns, ...rows.map((row) => columns.map((column) => row[column]))]
  const cells = sheetRows.map((row, rowIndex) => {
    const rowNumber = rowIndex + 1
    const entries = row.map((value, columnIndex) => {
      const reference = `${columnName(columnIndex + 1)}${rowNumber}`
      if (typeof value === 'number' && Number.isFinite(value)) {
        return `<c r="${reference}" t="n"><v>${value}</v></c>`
      }
      return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xml(String(value ?? ''))}</t></is></c>`
    }).join('')
    return `<row r="${rowNumber}">${entries}</row>`
  }).join('')
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="调查台账" sheetId="1" r:id="rId1"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
  zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells}</sheetData></worksheet>`)
  download(await zip.generateAsync({ type: 'blob' }), `${safeName(project.name)}-调查台账.xlsx`)
}

export async function exportCamtrap(project: Project, images: ImageRecord[]): Promise<void> {
  const rows = getVerifiedRows(project, images)
  const deployments = project.sites.map((site) => ({
    deploymentID: site.siteId,
    locationID: site.siteId,
    locationName: site.siteName,
    latitude: site.lat,
    longitude: site.lon,
    deploymentStart: camtrapTimestamp(site.deploymentStart, project.timezoneOffset),
    deploymentEnd: camtrapTimestamp(site.deploymentEnd, project.timezoneOffset),
    habitat: site.habitat || '',
  }))
  const media = rows.map(({ image, site }) => ({
    mediaID: image.id,
    deploymentID: site?.siteId || image.siteId || '',
    timestamp: camtrapTimestamp(image.captureTime, project.timezoneOffset),
    filePath: image.filePath.replaceAll('\\', '/').replace(/^\/+/, ''),
    fileName: image.fileName,
    filePublic: false,
    fileMediatype: 'image/jpeg',
  }))
  const detections = rows.flatMap(({ image, annotation }) => {
    if (annotation.isFalseTrigger) return []
    const found = image.detections
    return (found.length ? found : [undefined]).map((detection, index) => ({
      observationID: `${image.id}-${index + 1}`,
      deploymentID: image.siteId || '',
      mediaID: image.id,
      eventID: image.id,
      eventStart: camtrapTimestamp(image.captureTime, project.timezoneOffset),
      eventEnd: camtrapTimestamp(image.captureTime, project.timezoneOffset),
      observationLevel: 'media',
      observationType: annotation.category === 'person' ? 'human' : annotation.category === 'vehicle' ? 'vehicle' : 'animal',
      scientificName: annotation.scientificName || '',
      count: annotation.count ?? 1,
      individualID: annotation.individualId || '',
      bboxX: detection?.bbox[0] ?? '',
      bboxY: detection?.bbox[1] ?? '',
      bboxWidth: detection ? detection.bbox[2] - detection.bbox[0] : '',
      bboxHeight: detection ? detection.bbox[3] - detection.bbox[1] : '',
      classificationMethod: 'human',
      classifiedBy: annotation.annotatedBy,
      classificationTimestamp: annotation.annotatedAt,
      classificationProbability: annotation.category === 'animal'
        ? detection?.speciesNetConfidence ?? detection?.speciesPrediction?.confidence ?? ''
        : detection?.detectorConfidence ?? detection?.confidence ?? '',
      observationComments: annotationRemarks(annotation.notes, annotation.englishName),
    }))
  })
  const deploymentColumns = ['deploymentID', 'locationID', 'locationName', 'latitude', 'longitude', 'deploymentStart', 'deploymentEnd', 'habitat']
  const mediaColumns = ['mediaID', 'deploymentID', 'timestamp', 'filePath', 'filePublic', 'fileName', 'fileMediatype']
  const detectionColumns = ['observationID', 'deploymentID', 'mediaID', 'eventID', 'eventStart', 'eventEnd', 'observationLevel', 'observationType', 'scientificName', 'count', 'individualID', 'bboxX', 'bboxY', 'bboxWidth', 'bboxHeight', 'classificationMethod', 'classifiedBy', 'classificationTimestamp', 'classificationProbability', 'observationComments']
  const taxonomicNames = [...new Set(rows
    .filter(({ annotation }) => !annotation.isFalseTrigger && annotation.category === 'animal')
    .map(({ annotation }) => annotation.scientificName)
    .filter((name): name is string => Boolean(name)))]
  const spatial = {
    type: 'FeatureCollection',
    features: project.sites.map((site) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [site.lon, site.lat] },
      properties: { siteId: site.siteId, siteName: site.siteName },
    })),
  }
  const zip = new JSZip()
  zip.file('deployments.csv', csv(deployments, deploymentColumns))
  zip.file('media.csv', csv(media, mediaColumns))
  zip.file('observations.csv', csv(detections, detectionColumns))
  zip.file('datapackage.json', JSON.stringify({
    name: project.id,
    title: project.name,
    profile: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0/camtrap-dp-profile.json',
    created: new Date().toISOString(),
    contributors: [{ title: project.lead || 'Unknown', role: 'contributor' }],
    project: {
      id: project.id,
      title: project.name,
      description: project.notes,
      samplingDesign: project.samplingDesign || 'opportunistic',
      captureMethod: ['activityDetection'],
      individualAnimals: rows.some(({ annotation }) => Boolean(annotation.individualId)),
      observationLevel: ['media'],
    },
    spatial,
    temporal: {
      start: project.sites.map((site) => site.deploymentStart).filter(Boolean).sort()[0]?.slice(0, 10) || '',
      end: project.sites.map((site) => site.deploymentEnd).filter(Boolean).sort().at(-1)?.slice(0, 10) || '',
    },
    taxonomic: { scientificName: taxonomicNames.length ? 'Animalia' : '' , taxonRank: 'kingdom', kingdom: 'Animalia' },
    resources: [
      { name: 'deployments', path: 'deployments.csv', profile: 'tabular-data-resource', schema: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0/deployments-table-schema.json' },
      { name: 'media', path: 'media.csv', profile: 'tabular-data-resource', schema: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0/media-table-schema.json' },
      { name: 'observations', path: 'observations.csv', profile: 'tabular-data-resource', schema: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0/observations-table-schema.json' },
    ],
    version: '1.0',
    keywords: ['camera trap', 'biodiversity'],
  }, null, 2))
  zip.file('README-export.txt', exportReadme(project, 'Camtrap DP 1.0', rows.length))
  const blob = await zip.generateAsync({ type: 'blob' })
  download(blob, `${safeName(project.name)}-camtrap-dp.zip`)
}

export async function exportDwca(project: Project, images: ImageRecord[]): Promise<void> {
  const rows = getVerifiedRows(project, images)
  const occurrences = rows.filter(({ annotation }) => !annotation.isFalseTrigger && annotation.category === 'animal').map(({ image, site, annotation }) => ({
    occurrenceID: `urn:uuid:${image.id}`,
    basisOfRecord: 'MachineObservation',
    scientificName: annotation.scientificName || '',
    vernacularName: annotation.taxonName || '',
    eventDate: camtrapTimestamp(image.captureTime, project.timezoneOffset),
    decimalLatitude: site?.lat ?? '',
    decimalLongitude: site?.lon ?? '',
    geodeticDatum: 'WGS84',
    identifiedBy: annotation.annotatedBy,
    identificationDate: annotation.annotatedAt,
    identificationRemarks: annotationRemarks(annotation.notes, annotation.englishName),
    occurrenceRemarks: `cameraId=${image.cameraId || ''}; siteId=${image.siteId || ''}`,
    individualCount: annotation.count ?? 1,
    occurrenceStatus: 'present',
    license: 'CC-BY-4.0',
  }))
  const media = rows.filter(({ annotation }) => !annotation.isFalseTrigger && annotation.category === 'animal').map(({ image }) => ({
    coreid: `urn:uuid:${image.id}`,
    identifier: image.filePath.replaceAll('\\', '/').replace(/^\/+/, ''),
    type: 'StillImage',
    title: image.fileName,
    format: 'image/jpeg',
    license: 'CC-BY-4.0',
    created: camtrapTimestamp(image.captureTime, project.timezoneOffset),
    creator: project.lead || '',
    accessURI: '',
    references: `urn:uuid:${image.id}`,
  }))
  const multimediaColumns = ['identifier', 'type', 'title', 'format', 'license', 'created', 'creator', 'accessURI', 'references']
  const meta = `<?xml version="1.0" encoding="UTF-8"?>\n<archive xmlns="http://rs.tdwg.org/dwc/text/">\n  <core encoding="UTF-8" fieldsTerminatedBy="\\t" linesTerminatedBy="\\n" fieldsEnclosedBy="" ignoreHeaderLines="1" rowType="http://rs.tdwg.org/dwc/terms/Occurrence">\n    <files><location>occurrence.txt</location></files>\n    <id index="0"/>\n    ${['basisOfRecord','scientificName','vernacularName','eventDate','decimalLatitude','decimalLongitude','geodeticDatum','identifiedBy','identificationDate','identificationRemarks','occurrenceRemarks','individualCount','occurrenceStatus','license'].map((term, index) => `<field index="${index + 1}" term="http://rs.tdwg.org/dwc/terms/${term}"/>`).join('\n    ')}\n  </core>\n  <extension rowType="http://rs.gbif.org/terms/1.0/Multimedia">\n    <files><location>multimedia.txt</location></files>\n    <coreid index="0"/>\n    ${multimediaColumns.map((term, index) => `<field index="${index + 1}" term="http://purl.org/dc/terms/${term}"/>`).join('\n    ')}\n  </extension>\n</archive>`
  const occurrenceColumns = ['occurrenceID', 'basisOfRecord', 'scientificName', 'vernacularName', 'eventDate', 'decimalLatitude', 'decimalLongitude', 'geodeticDatum', 'identifiedBy', 'identificationDate', 'identificationRemarks', 'occurrenceRemarks', 'individualCount', 'occurrenceStatus', 'license']
  const zip = new JSZip()
  zip.file('occurrence.txt', tsv(occurrences, occurrenceColumns))
  zip.file('multimedia.txt', tsv(media.map(({ coreid, ...fields }) => ({ coreid, ...fields })), ['coreid', ...multimediaColumns]))
  zip.file('meta.xml', meta)
  zip.file('README-export.txt', exportReadme(project, 'Darwin Core Archive', occurrences.length))
  const blob = await zip.generateAsync({ type: 'blob' })
  download(blob, `${safeName(project.name)}-dwca.zip`)
}

export async function exportBackup(project: Project, images: ImageRecord[]): Promise<void> {
  const backupImages = images.map((image) => {
    const backupImage = { ...image }
    delete backupImage.localFilePath
    return backupImage
  })
  const payload = {
    format: 'wild-sift-project',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project,
    images: backupImages,
    note: 'Original image files and local filesystem paths are not included.',
  }
  download(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${safeName(project.name)}-backup.json`)
}

function exportReadme(project: Project, format: string, count: number): string {
  return [
    'Wild Sift 导出说明',
    `项目：${project.name}`,
    `导出时间：${new Date().toISOString()}`,
    `格式：${format}`,
    `导出人工复核记录：${count}`,
    `相机时区：${project.timezoneOffset || '未设置；不擅自推定'}`,
    '坐标基准：WGS84（如位点坐标填写正确）',
    '本包不包含原始影像，影像由调查方本地存档。',
    '未复核记录不会进入本导出包。',
  ].join('\n')
}

function camtrapTimestamp(value?: string, timezoneOffset?: string): string {
  if (!value) return ''
  const timestamp = value.replace(' ', 'T')
  if (hasTimezoneSuffix(timestamp)) return isValidIsoDateTime(timestamp) ? timestamp : ''
  if (!isValidTimezoneOffset(timezoneOffset)) return ''
  const zonedTimestamp = `${timestamp}${timezoneOffset}`
  return isValidIsoDateTime(zonedTimestamp) ? zonedTimestamp : ''
}

function xml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function safeName(value: string): string {
  return value.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').trim() || 'wild-sift-project'
}

function columnName(index: number): string {
  let name = ''
  while (index > 0) {
    const remainder = (index - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    index = Math.floor((index - 1) / 26)
  }
  return name
}

export function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  window.setTimeout(() => {
    URL.revokeObjectURL(url)
    link.remove()
  }, 1000)
}
