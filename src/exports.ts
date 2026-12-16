import JSZip from 'jszip'
import { createProjectBackup } from './backup'
import { DATA_LICENSE_OPTIONS } from './dataLicense'
import { getImageObservations, isImageReviewed, type ImageObservation, type ObservationAnnotation } from './observationState'
import { hasTimezoneSuffix, isValidIsoDateTime, isValidTimezoneOffset } from './parsing'
import type { ImageRecord, Project } from './types'

const csv = (rows: Record<string, unknown>[], columns: string[]) => {
  const quote = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`
  return `\uFEFF${[columns.map(quote).join(','), ...rows.map((row) => columns.map((column) => quote(row[column])).join(','))].join('\r\n')}`
}

const tsv = (rows: Record<string, unknown>[], columns: string[]) => {
  const clean = (value: unknown) => String(value ?? '').replaceAll('\t', ' ').replaceAll('\r', ' ').replaceAll('\n', ' ')
  return `\uFEFF${[columns.join('\t'), ...rows.map((row) => columns.map((column) => clean(row[column])).join('\t'))].join('\r\n')}`
}

function annotationRemarks(notes: string | undefined, englishName: string | undefined): string {
  return [
    notes?.trim(),
    englishName?.trim() ? `English common name: ${englishName.trim()}` : undefined,
  ].filter((value): value is string => Boolean(value)).join('; ')
}

function exportAnnotator(value: string): string {
  const annotator = value.trim()
  return annotator === '未填写' ? '' : annotator
}

function isFalseTrigger(annotation: ObservationAnnotation): boolean {
  return annotation.category === 'false-trigger'
    || ('isFalseTrigger' in annotation && annotation.isFalseTrigger)
}

function getVerifiedRows(project: Project, images: ImageRecord[]) {
  return images.filter(isImageReviewed).map((image) => {
    const site = project.sites.find((item) => item.siteId === image.siteId)
    return { image, site, observations: getImageObservations(image) }
  })
}

export async function exportWorkbook(project: Project, images: ImageRecord[]): Promise<void> {
  const rows: Record<string, unknown>[] = getVerifiedRows(project, images).flatMap(({ image, site, observations }) =>
    observations.map(({ annotation, detection, detectionIndex }) => ({
      相机编号: image.cameraId || '',
      位点: site?.siteName || image.siteId || '',
      经度: site?.lon ?? '',
      纬度: site?.lat ?? '',
      拍摄时间: image.captureTime || '',
      物种中文名: annotation.category === 'animal' ? annotation.taxonName || '' : '',
      物种英文名: annotation.category === 'animal' ? annotation.englishName || '' : '',
      学名: annotation.category === 'animal' ? annotation.scientificName || '' : '',
      数量: annotation.count ?? '',
      判定类型: isFalseTrigger(annotation) ? '假触发' : annotation.category,
      检测框序号: detectionIndex === undefined ? '' : detectionIndex + 1,
      检测框X: detection?.bbox[0] ?? '',
      检测框Y: detection?.bbox[1] ?? '',
      检测框宽: detection ? detection.bbox[2] - detection.bbox[0] : '',
      检测框高: detection ? detection.bbox[3] - detection.bbox[1] : '',
      标注人: annotation.annotatedBy,
      备注: annotation.notes || '',
      文件名: image.fileName,
    })),
  )
  const columns = Object.keys(rows[0] ?? {
    相机编号: '', 位点: '', 经度: '', 纬度: '', 拍摄时间: '', 物种中文名: '', 物种英文名: '',
    学名: '', 数量: '', 判定类型: '', 检测框序号: '', 检测框X: '', 检测框Y: '', 检测框宽: '',
    检测框高: '', 标注人: '', 备注: '', 文件名: '',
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
  const dataLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.dataLicense)
  const mediaLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.mediaLicense)
  const publicLicenses = dataLicense?.uri && mediaLicense?.uri
    ? [
        { name: dataLicense.value, path: dataLicense.uri, title: dataLicense.title, scope: 'data' },
        { name: mediaLicense.value, path: mediaLicense.uri, title: mediaLicense.title, scope: 'media' },
      ]
    : undefined
  const media = rows.map(({ image, site }) => ({
    mediaID: image.id,
    deploymentID: site?.siteId || image.siteId || '',
    captureMethod: 'activityDetection',
    timestamp: camtrapTimestamp(image.captureTime, project.timezoneOffset),
    filePath: image.filePath.replaceAll('\\', '/').replace(/^\/+/, ''),
    filePublic: false,
    fileName: image.fileName,
    fileMediatype: 'image/jpeg',
    exifData: '',
    favorite: '',
    mediaComments: '',
  }))
  const deployments = project.sites.map((site) => ({
    deploymentID: site.siteId,
    locationID: site.siteId,
    locationName: site.siteName,
    latitude: site.lat,
    longitude: site.lon,
    coordinateUncertainty: '',
    deploymentStart: camtrapTimestamp(site.deploymentStart, project.timezoneOffset),
    deploymentEnd: camtrapTimestamp(site.deploymentEnd, project.timezoneOffset),
    setupBy: '',
    cameraID: '',
    cameraModel: '',
    cameraDelay: '',
    cameraHeight: '',
    cameraDepth: '',
    cameraTilt: '',
    cameraHeading: '',
    detectionDistance: '',
    timestampIssues: media.some((item) => item.deploymentID === site.siteId && !item.timestamp),
    baitUse: '',
    featureType: '',
    habitat: site.habitat || '',
    deploymentGroups: '',
    deploymentTags: '',
    deploymentComments: '',
  }))
  const detections = rows.flatMap(({ image, observations }) => {
    const hasDetectionAnnotations = image.detections.some((detection) => detection.annotation?.verified)
    const camtrapObservations: ImageObservation[] = image.annotation?.verified
      && !image.annotation.isFalseTrigger
      && image.detections.length
      && !hasDetectionAnnotations
      ? [...image.detections.map((detection, detectionIndex) => ({
          annotation: image.annotation!,
          detection,
          detectionIndex,
        })), ...observations.filter((observation) => observation.manualObservationId)]
      : observations
    return camtrapObservations.flatMap((observation) => {
      const { annotation, detection, detectionIndex, manualObservationId } = observation
      const isBlank = isFalseTrigger(annotation)
      if (isBlank && detection) return []
      const detectionKey = detection?.id || String((detectionIndex ?? 0) + 1)
      const observationType = isBlank
        ? 'blank'
        : annotation.category === 'person'
          ? 'human'
          : annotation.category === 'vehicle'
            ? 'vehicle'
            : 'animal'
      return [{
        observationID: manualObservationId ? `${image.id}-manual-${manualObservationId}` : detection
          ? `${image.id}-${detectionKey}`
          : `${image.id}-image`,
        deploymentID: image.siteId || '',
        mediaID: image.id,
        eventID: image.id,
        eventStart: camtrapTimestamp(image.captureTime, project.timezoneOffset),
        eventEnd: camtrapTimestamp(image.captureTime, project.timezoneOffset),
        observationLevel: 'media',
        observationType,
        cameraSetupType: '',
        scientificName: observationType === 'animal' ? annotation.scientificName || '' : '',
        count: isBlank ? '' : annotation.count ?? 1,
        lifeStage: '',
        sex: '',
        behavior: '',
        individualID: annotation.individualId || '',
        individualPositionRadius: '',
        individualPositionAngle: '',
        individualSpeed: '',
        bboxX: detection?.bbox[0] ?? '',
        bboxY: detection?.bbox[1] ?? '',
        bboxWidth: detection ? detection.bbox[2] - detection.bbox[0] : '',
        bboxHeight: detection ? detection.bbox[3] - detection.bbox[1] : '',
        classificationMethod: 'human',
        classifiedBy: exportAnnotator(annotation.annotatedBy),
        classificationTimestamp: camtrapTimestamp(annotation.annotatedAt),
        classificationProbability: observationType === 'animal'
          ? detection?.speciesNetConfidence ?? detection?.speciesPrediction?.confidence ?? ''
          : detection?.detectorConfidence ?? detection?.confidence ?? '',
        observationTags: '',
        observationComments: annotationRemarks(
          annotation.notes,
          observationType === 'animal' ? annotation.englishName : undefined,
        ),
      }]
    })
  })
  const deploymentColumns = ['deploymentID', 'locationID', 'locationName', 'latitude', 'longitude', 'coordinateUncertainty', 'deploymentStart', 'deploymentEnd', 'setupBy', 'cameraID', 'cameraModel', 'cameraDelay', 'cameraHeight', 'cameraDepth', 'cameraTilt', 'cameraHeading', 'detectionDistance', 'timestampIssues', 'baitUse', 'featureType', 'habitat', 'deploymentGroups', 'deploymentTags', 'deploymentComments']
  const mediaColumns = ['mediaID', 'deploymentID', 'captureMethod', 'timestamp', 'filePath', 'filePublic', 'fileName', 'fileMediatype', 'exifData', 'favorite', 'mediaComments']
  const detectionColumns = ['observationID', 'deploymentID', 'mediaID', 'eventID', 'eventStart', 'eventEnd', 'observationLevel', 'observationType', 'cameraSetupType', 'scientificName', 'count', 'lifeStage', 'sex', 'behavior', 'individualID', 'individualPositionRadius', 'individualPositionAngle', 'individualSpeed', 'bboxX', 'bboxY', 'bboxWidth', 'bboxHeight', 'classificationMethod', 'classifiedBy', 'classificationTimestamp', 'classificationProbability', 'observationTags', 'observationComments']
  const taxonomicNames = [...new Set(detections
    .filter((detection) => detection.observationType === 'animal')
    .map((detection) => detection.scientificName)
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
    profile: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0.2/camtrap-dp-profile.json',
    created: new Date().toISOString(),
    contributors: [{ title: project.lead || 'Unknown', role: 'contributor' }],
    project: {
      id: project.id,
      title: project.name,
      description: project.notes,
      samplingDesign: project.samplingDesign || 'opportunistic',
      captureMethod: ['activityDetection'],
      individualAnimals: detections.some((detection) => Boolean(detection.individualID)),
      observationLevel: ['media'],
    },
    ...(publicLicenses ? { licenses: publicLicenses } : {}),
    spatial,
    temporal: {
      start: project.sites.map((site) => site.deploymentStart).filter(Boolean).sort()[0]?.slice(0, 10) || '',
      end: project.sites.map((site) => site.deploymentEnd).filter(Boolean).sort().at(-1)?.slice(0, 10) || '',
    },
    taxonomic: taxonomicNames.map((scientificName) => ({ scientificName, kingdom: 'Animalia' })),
    resources: [
      { name: 'deployments', path: 'deployments.csv', profile: 'tabular-data-resource', schema: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0.2/deployments-table-schema.json' },
      { name: 'media', path: 'media.csv', profile: 'tabular-data-resource', schema: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0.2/media-table-schema.json' },
      { name: 'observations', path: 'observations.csv', profile: 'tabular-data-resource', schema: 'https://raw.githubusercontent.com/tdwg/camtrap-dp/1.0.2/observations-table-schema.json' },
    ],
    version: '1.0',
    keywords: ['camera trap', 'biodiversity'],
  }, null, 2))
  zip.file('README-export.txt', exportReadme(project, 'Camtrap DP 1.0.2', detections.length))
  const blob = await zip.generateAsync({ type: 'blob' })
  download(blob, `${safeName(project.name)}-camtrap-dp.zip`)
}

export async function exportDwca(project: Project, images: ImageRecord[]): Promise<void> {
  const rows = getVerifiedRows(project, images)
  const dataLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.dataLicense)
  const mediaLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.mediaLicense)
  const dataLicenseUri = dataLicense?.uri ?? ''
  const mediaLicenseUri = mediaLicense?.uri ?? ''
  const occurrenceEntries = rows.flatMap(({ image, site, observations }) => observations.flatMap((observation) => {
    const { annotation, detection, detectionIndex, manualObservationId } = observation
    if (isFalseTrigger(annotation) || annotation.category !== 'animal') return []
    const occurrenceID = manualObservationId ? `urn:wild-sift:occurrence:${image.id}:manual:${manualObservationId}` : detection
      ? `urn:wild-sift:occurrence:${image.id}:${detection.id || (detectionIndex ?? 0) + 1}`
      : `urn:uuid:${image.id}`
    return [{
      image,
      detection,
      detectionIndex,
      occurrence: {
        occurrenceID,
        basisOfRecord: 'MachineObservation',
        scientificName: annotation.scientificName || '',
        vernacularName: annotation.taxonName || '',
        eventDate: camtrapTimestamp(image.captureTime, project.timezoneOffset),
        decimalLatitude: site?.lat ?? '',
        decimalLongitude: site?.lon ?? '',
        geodeticDatum: 'WGS84',
        identifiedBy: exportAnnotator(annotation.annotatedBy),
        identificationDate: annotation.annotatedAt,
        identificationRemarks: annotationRemarks(annotation.notes, annotation.englishName),
        occurrenceRemarks: [
          `cameraId=${image.cameraId || ''}`,
          `siteId=${image.siteId || ''}`,
          ...(detection ? [`detectionID=${detection.id || (detectionIndex ?? 0) + 1}`] : []),
        ].join('; '),
        individualCount: annotation.count ?? 1,
        occurrenceStatus: 'present',
        license: dataLicenseUri,
      },
    }]
  }))
  const occurrences = occurrenceEntries.map(({ occurrence }) => occurrence)
  const media = occurrenceEntries.map(({ image, occurrence }) => ({
    coreid: occurrence.occurrenceID,
    identifier: image.filePath.replaceAll('\\', '/').replace(/^\/+/, ''),
    type: 'StillImage',
    title: image.fileName,
    format: 'image/jpeg',
    license: mediaLicenseUri,
    created: camtrapTimestamp(image.captureTime, project.timezoneOffset),
    creator: project.lead || '',
    accessURI: '',
    references: `urn:uuid:${image.id}`,
  }))
  const multimediaColumns = ['identifier', 'type', 'title', 'format', 'license', 'created', 'creator', 'accessURI', 'references']
  const measurementColumns = [
    'measurementType',
    'measurementValue',
    'measurementUnit',
    'measurementDeterminedDate',
    'measurementDeterminedBy',
    'measurementMethod',
    'measurementRemarks',
  ]
  const measurements = occurrenceEntries.flatMap(({ occurrence, detection, detectionIndex }) => {
    if (!detection) return []
    const detectionId = detection.id || String((detectionIndex ?? 0) + 1)
    const determined = {
      coreid: occurrence.occurrenceID,
      measurementDeterminedDate: occurrence.identificationDate,
      measurementDeterminedBy: occurrence.identifiedBy,
      measurementRemarks: `detectionID=${detectionId}`,
    }
    const detectorConfidence = detection.detectorConfidence ?? detection.confidence
    const speciesNetConfidence = detection.speciesNetConfidence ?? detection.speciesPrediction?.confidence
    return [
      {
        ...determined,
        measurementType: 'boundingBox',
        measurementValue: JSON.stringify([
          detection.bbox[0],
          detection.bbox[1],
          detection.bbox[2] - detection.bbox[0],
          detection.bbox[3] - detection.bbox[1],
        ]),
        measurementUnit: 'normalized coordinates',
        measurementMethod: 'MegaDetector',
      },
      ...(detectorConfidence === undefined || detectorConfidence === null ? [] : [{
        ...determined,
        measurementType: 'detectionConfidence',
        measurementValue: String(detectorConfidence),
        measurementUnit: 'probability',
        measurementMethod: 'MegaDetector',
      }]),
      ...(speciesNetConfidence === undefined || speciesNetConfidence === null ? [] : [{
        ...determined,
        measurementType: 'speciesNetConfidence',
        measurementValue: String(speciesNetConfidence),
        measurementUnit: 'probability',
        measurementMethod: 'SpeciesNet',
      }]),
    ]
  })
  const meta = `<?xml version="1.0" encoding="UTF-8"?>
<archive xmlns="http://rs.tdwg.org/dwc/text/">
  <core encoding="UTF-8" fieldsTerminatedBy="\\t" linesTerminatedBy="\\n" fieldsEnclosedBy="" ignoreHeaderLines="1" rowType="http://rs.tdwg.org/dwc/terms/Occurrence">
    <files><location>occurrence.txt</location></files>
    <id index="0"/>
    ${['basisOfRecord', 'scientificName', 'vernacularName', 'eventDate', 'decimalLatitude', 'decimalLongitude', 'geodeticDatum', 'identifiedBy', 'identificationDate', 'identificationRemarks', 'occurrenceRemarks', 'individualCount', 'occurrenceStatus', 'license'].map((term, index) => `<field index="${index + 1}" term="http://rs.tdwg.org/dwc/terms/${term}"/>`).join('\n    ')}
  </core>
  <extension rowType="http://rs.gbif.org/terms/1.0/Multimedia">
    <files><location>multimedia.txt</location></files>
    <coreid index="0"/>
    ${multimediaColumns.map((term, index) => `<field index="${index + 1}" term="http://purl.org/dc/terms/${term}"/>`).join('\n    ')}
  </extension>
  <extension rowType="http://rs.tdwg.org/dwc/terms/MeasurementOrFact">
    <files><location>measurementOrFact.txt</location></files>
    <coreid index="0"/>
    ${measurementColumns.map((term, index) => `<field index="${index + 1}" term="http://rs.tdwg.org/dwc/terms/${term}"/>`).join('\n    ')}
  </extension>
</archive>`
  const occurrenceColumns = ['occurrenceID', 'basisOfRecord', 'scientificName', 'vernacularName', 'eventDate', 'decimalLatitude', 'decimalLongitude', 'geodeticDatum', 'identifiedBy', 'identificationDate', 'identificationRemarks', 'occurrenceRemarks', 'individualCount', 'occurrenceStatus', 'license']
  const zip = new JSZip()
  zip.file('occurrence.txt', tsv(occurrences, occurrenceColumns))
  zip.file('multimedia.txt', tsv(media.map(({ coreid, ...fields }) => ({ coreid, ...fields })), ['coreid', ...multimediaColumns]))
  zip.file('measurementOrFact.txt', tsv(measurements, ['coreid', ...measurementColumns]))
  zip.file('meta.xml', meta)
  zip.file('README-export.txt', exportReadme(project, 'Darwin Core Archive', occurrences.length))
  const blob = await zip.generateAsync({ type: 'blob' })
  download(blob, `${safeName(project.name)}-dwca.zip`)
}

export async function exportBackup(project: Project, images: ImageRecord[]): Promise<void> {
  const payload = createProjectBackup(project, images)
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
    `数据许可证（元数据）：${licenseDescription(project.dataLicense)}`,
    `影像许可证：${licenseDescription(project.mediaLicense)}`,
    'Camtrap DP 仅在数据和影像许可均为公开许可证时写入许可证信息。',
    '坐标基准：WGS84（如位点坐标填写正确）',
    '本包不包含原始影像，影像由调查方本地存档。',
    '未复核记录不会进入本导出包。',
  ].join('\n')
}

function licenseDescription(value?: Project['dataLicense']): string {
  const license = DATA_LICENSE_OPTIONS.find((option) => option.value === value)
  if (!license) return '未设置；公开或提交前请确认并填写适用许可证。'
  return license.uri
    ? `${license.label} (${license.uri})`
    : '不公开（不提供公开授权）。'
}

function camtrapTimestamp(value?: string, timezoneOffset?: string): string {
  if (!value) return ''
  let timestamp = value.replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(timestamp)) timestamp += ':00'
  if (hasTimezoneSuffix(timestamp)) {
    if (!isValidIsoDateTime(timestamp)) return ''
    return timestamp.replace(/\.\d+(?=(?:Z|[+-]\d{2}:\d{2})$)/i, '')
  }
  if (!isValidTimezoneOffset(timezoneOffset)) return ''
  timestamp += timezoneOffset
  if (!isValidIsoDateTime(timestamp)) return ''
  return timestamp.replace(/\.\d+(?=(?:Z|[+-]\d{2}:\d{2})$)/i, '')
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
