import type { Annotation, CustomTaxon, Detection, DetectionAnnotation, ImageRecord, ManualObservation, Project, Site } from './types'
import { DATA_LICENSE_OPTIONS } from './dataLicense'

export interface ProjectBackup {
  project: Project
  images: ImageRecord[]
}

interface ProjectBackupFile extends ProjectBackup {
  format: 'wild-sift-project'
  schemaVersion: 1
  exportedAt: string
  note: string
}

const samplingDesigns = [
  'simpleRandom',
  'systematicRandom',
  'clusteredRandom',
  'experimental',
  'targeted',
  'opportunistic',
]

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || isString(value)
}

function isOptionalSha256(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && /^[a-f\d]{64}$/i.test(value))
}

function isOptionalNullableString(value: unknown): boolean {
  return value === undefined || value === null || isString(value)
}

function isConfidence(value: unknown, nullable = false): boolean {
  return value === undefined
    || (nullable && value === null)
    || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)
}

function isDetectionCategory(value: unknown): value is Detection['category'] {
  return value === 'animal' || value === 'person' || value === 'vehicle'
}

function isAnnotationCategory(value: unknown): value is Annotation['category'] {
  return isDetectionCategory(value) || value === 'false-trigger'
}

function isSamplingDesign(value: unknown): value is NonNullable<Project['samplingDesign']> {
  return typeof value === 'string' && samplingDesigns.some((samplingDesign) => samplingDesign === value)
}

function isDataLicense(value: unknown): value is NonNullable<Project['dataLicense']> {
  return DATA_LICENSE_OPTIONS.some((option) => option.value === value)
}

function isNormalizedBoundingBox(value: unknown): value is Detection['bbox'] {
  if (!Array.isArray(value) || value.length !== 4) return false
  const [xmin, ymin, xmax, ymax] = value
  return typeof xmin === 'number'
    && Number.isFinite(xmin)
    && xmin >= 0
    && typeof ymin === 'number'
    && Number.isFinite(ymin)
    && ymin >= 0
    && typeof xmax === 'number'
    && Number.isFinite(xmax)
    && xmax <= 1
    && xmin <= xmax
    && typeof ymax === 'number'
    && Number.isFinite(ymax)
    && ymax <= 1
    && ymin <= ymax
}

function isSite(value: unknown): value is Site {
  return isObjectRecord(value)
    && isString(value.siteId)
    && isString(value.siteName)
    && typeof value.lon === 'number'
    && Number.isFinite(value.lon)
    && typeof value.lat === 'number'
    && Number.isFinite(value.lat)
    && isOptionalString(value.habitat)
    && isOptionalString(value.deploymentStart)
    && isOptionalString(value.deploymentEnd)
}

function isSpeciesPrediction(value: unknown): boolean {
  return isObjectRecord(value)
    && isString(value.label)
    && typeof value.confidence === 'number'
    && isConfidence(value.confidence)
    && isOptionalNullableString(value.scientificName)
    && isOptionalNullableString(value.taxonRank)
    && isString(value.source)
}

function isCustomTaxon(value: unknown): value is CustomTaxon {
  return isObjectRecord(value)
    && isString(value.id) && Boolean(value.id)
    && isTaxonomyPath(value.ranks, true)
    && isString(value.taxonName)
    && isString(value.scientificName)
    && Boolean(value.taxonName.trim() || value.scientificName.trim())
}

function isTaxonomyPath(value: unknown, allowEmpty = false): value is [string, string, string, string] {
  return Array.isArray(value) && value.length === 4 && value.every(isString)
    && (allowEmpty || value.some((rank) => Boolean(rank.trim())))
    && value.every((rank) => rank === rank.trim())
    && value.every((rank, index) => !rank || index === 0 || Boolean(value[index - 1]))
}

function isProject(value: unknown): value is Project {
  if (!isObjectRecord(value)) return false
  return isString(value.id)
    && Boolean(value.id)
    && isString(value.name)
    && isString(value.lead)
    && Number.isInteger(value.year)
    && isString(value.region)
    && isString(value.notes)
    && isString(value.createdAt)
    && Array.isArray(value.sites)
    && value.sites.every(isSite)
    && isOptionalString(value.timezoneOffset)
    && (value.samplingDesign === undefined || isSamplingDesign(value.samplingDesign))
    && (value.dataLicense === undefined || isDataLicense(value.dataLicense))
    && (value.mediaLicense === undefined || isDataLicense(value.mediaLicense))
    && (value.customTaxa === undefined || (Array.isArray(value.customTaxa)
      && value.customTaxa.every(isCustomTaxon)
      && new Set(value.customTaxa.map((taxon: CustomTaxon) => taxon.id)).size === value.customTaxa.length))
    && (value.customTaxonomyPaths === undefined || (Array.isArray(value.customTaxonomyPaths)
      && value.customTaxonomyPaths.every((path) => isTaxonomyPath(path))))
}

function isDetection(value: unknown): value is Detection {
  if (!isObjectRecord(value) || !isNormalizedBoundingBox(value.bbox)) return false
  const annotation = value.annotation
  const validAnnotation = annotation === undefined
    || annotation === null
    || isDetectionAnnotation(annotation)
  const prediction = value.speciesPrediction
  const validPrediction = prediction === undefined
    || prediction === null
    || isSpeciesPrediction(prediction)
  const candidates = value.speciesCandidates
  const validCandidates = candidates === undefined
    || (Array.isArray(candidates) && candidates.every(isSpeciesPrediction))
  return isOptionalString(value.id)
    && isDetectionCategory(value.category)
    && isConfidence(value.speciesNetConfidence, true)
    && isConfidence(value.detectorConfidence, true)
    && isConfidence(value.confidence)
    && validAnnotation
    && validPrediction
    && validCandidates
}

function isAnnotation(value: unknown): value is Annotation {
  if (!isObjectRecord(value)) return false
  const count = value.count
  const validCount = count === undefined
    || (typeof count === 'number' && Number.isInteger(count) && count >= 1)
  return typeof value.verified === 'boolean'
    && typeof value.isFalseTrigger === 'boolean'
    && isAnnotationCategory(value.category)
    && isString(value.annotatedBy)
    && isString(value.annotatedAt)
    && isOptionalString(value.taxonName)
    && isOptionalString(value.englishName)
    && isOptionalString(value.scientificName)
    && validCount
    && isOptionalString(value.individualId)
    && isOptionalString(value.notes)
}

function isDetectionAnnotation(value: unknown): value is DetectionAnnotation {
  if (!isObjectRecord(value)) return false
  const count = value.count
  const validCount = count === undefined
    || (typeof count === 'number' && Number.isInteger(count) && count >= 1)
  return typeof value.verified === 'boolean'
    && isAnnotationCategory(value.category)
    && isOptionalString(value.taxonName)
    && isOptionalString(value.englishName)
    && isOptionalString(value.scientificName)
    && validCount
    && isOptionalString(value.individualId)
    && isOptionalString(value.notes)
    && isString(value.annotatedBy)
    && isString(value.annotatedAt)
}

function isManualObservation(value: unknown): value is ManualObservation {
  return isDetectionAnnotation(value) && isObjectRecord(value)
    && isString(value.id) && Boolean(value.id)
    && value.verified && value.category === 'animal'
    && Boolean(value.taxonName?.trim() || value.scientificName?.trim() || value.englishName?.trim())
}

function isImageRecord(value: unknown, projectId: string): value is ImageRecord {
  if (!isObjectRecord(value)) return false
  const annotation = value.annotation
  return isString(value.id)
    && Boolean(value.id)
    && value.projectId === projectId
    && isString(value.fileName)
    && isString(value.filePath)
    && isOptionalSha256(value.sha256)
    && isOptionalString(value.localFilePath)
    && isOptionalString(value.captureTime)
    && isOptionalString(value.cameraId)
    && isOptionalString(value.siteId)
    && Array.isArray(value.detections)
    && value.detections.every(isDetection)
    && (annotation === null || isAnnotation(annotation))
    && (value.manualObservations === undefined || (Array.isArray(value.manualObservations)
      && value.manualObservations.every(isManualObservation)
      && new Set(value.manualObservations.map((observation: ManualObservation) => observation.id)).size === value.manualObservations.length))
    && (value.status === 'unprocessed' || value.status === 'detected' || value.status === 'reviewed')
    && isString(value.importedAt)
}

export function createProjectBackup(project: Project, images: ImageRecord[]): ProjectBackupFile {
  return {
    format: 'wild-sift-project',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project,
    images: images.map(({ localFilePath: _localFilePath, ...image }) => image),
    note: 'Original image files and local filesystem paths are not included.',
  }
}

export function parseProjectBackup(contents: string): ProjectBackup {
  const payload: unknown = JSON.parse(contents)
  if (!isObjectRecord(payload) || payload.format !== 'wild-sift-project' || payload.schemaVersion !== 1) {
    throw new Error('备份格式或版本不受支持。')
  }
  const project = payload.project
  const images = payload.images
  if (!isProject(project) || !Array.isArray(images)) {
    throw new Error('备份内容不符合项目数据结构。')
  }
  if (!images.every((image) => isImageRecord(image, project.id))) {
    throw new Error('备份影像记录无效或不属于该项目。')
  }

  const restoredImages = images.map(({ localFilePath: _localFilePath, ...image }) => image)
  return { project, images: restoredImages }
}
