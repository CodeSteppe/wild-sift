<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import type { GeoJSONSource, Map as MapLibreMap, MapOptions } from 'maplibre-gl'
import type { Header as PMTilesHeader, PMTiles as PMTilesArchive, Protocol as PMTilesProtocol, TileType as PMTilesTileType } from 'pmtiles'
import { deleteImageRecord, deleteProject, importProject, listImages, listProjects, saveImages, saveProject } from './db'
import { hasTimezoneSuffix, isValidIsoDateTime, isValidTimezoneOffset, makeImageRecord, parseSitesCsv } from './parsing'
import { bilingualSpeciesName, chineseSpeciesName, englishSpeciesName } from './speciesNames'
import type { Annotation, AnnotationCategory, Detection, ImageRecord, Project, Site } from './types'

type View = 'overview' | 'review' | 'map' | 'quality' | 'export'
type MapStyle = Exclude<MapOptions['style'], string | undefined>
type MapStyleLayer = MapStyle['layers'][number]
const DEFAULT_MAP_MAX_ZOOM = 16

interface LocalPMTilesMap {
  fileName: string
  isDefault: boolean
  archiveKey: string
  archive: PMTilesArchive
  header: PMTilesHeader
  tileType: PMTilesTileType
  vectorLayerIds: string[]
  isProtomapsBasemap: boolean
  attribution: string
}

const detectionCategoryNames: Record<Detection['category'], string> = {
  animal: '动物 / animal',
  person: '人员 / person',
  vehicle: '车辆 / vehicle',
}

const projects = ref<Project[]>([])
const currentProject = ref<Project | null>(null)
const records = ref<ImageRecord[]>([])
const localFiles = new Map<string, File>()
let previewRequest = 0
const sidebarCollapsed = ref(false)
const view = ref<View>('overview')
const loading = ref(true)
const busy = ref(false)
const notice = ref('')
const errorMessage = ref('')
const currentIndex = ref(0)
const query = ref('')
const filterMode = ref('all')
const cameraFilter = ref('')
const siteFilter = ref('')
const speciesFilter = ref('')
const startDateFilter = ref('')
const endDateFilter = ref('')
const showProjectForm = ref(false)
const siteFileInput = ref<HTMLInputElement | null>(null)
const modalSiteFileInput = ref<HTMLInputElement | null>(null)
const imageInput = ref<HTMLInputElement | null>(null)
const directoryInput = ref<HTMLInputElement | null>(null)
const backupInput = ref<HTMLInputElement | null>(null)
const mapFileInput = ref<HTMLInputElement | null>(null)
const mapElement = ref<HTMLElement | null>(null)
const imageCanvasElement = ref<HTMLDivElement | null>(null)
const imageCanvasSize = ref({ width: 0, height: 0 })
const localPMTilesMap = shallowRef<LocalPMTilesMap | null>(null)
const defaultPMTilesLoading = ref(false)
const fileVersion = ref(0)
const currentFileUrl = ref('')
const currentImageAspectRatio = ref<number | null>(null)
const detectionOverlayWidth = computed(() => {
  const aspectRatio = currentImageAspectRatio.value
  const { width, height } = imageCanvasSize.value
  return aspectRatio && width > 0 && height > 0 ? Math.min(width, height * aspectRatio) : 100
})
const detectionOverlayHeight = computed(() => currentImageAspectRatio.value
  ? detectionOverlayWidth.value / currentImageAspectRatio.value
  : 100)
const selectedSite = ref('')
const detectorUrl = ref('http://127.0.0.1:8000')
const speciesConfidenceThreshold = ref(0.65)
const detectionProgress = ref(0)
const detectionTotal = ref(0)
const detectionPaused = ref(false)
const detectionCancelled = ref(false)
const failedDetectionIds = ref<string[]>([])
const projectStats = ref<Record<string, { images: number; reviewed: number }>>({})
let map: MapLibreMap | null = null
let imageCanvasResizeObserver: ResizeObserver | null = null
let mapRuntimePromise: Promise<typeof import('maplibre-gl')> | null = null
let pmtilesProtocol: PMTilesProtocol | null = null
let defaultPMTilesAttempted = false
let noticeTimer = 0

const projectForm = reactive({
  name: '',
  lead: '',
  year: new Date().getFullYear(),
  region: '',
  notes: '',
  sites: [] as Site[],
  timezoneOffset: '',
  samplingDesign: 'opportunistic' as NonNullable<Project['samplingDesign']>,
})
const form = reactive({
  category: 'animal' as AnnotationCategory,
  taxonName: '',
  englishName: '',
  scientificName: '',
  count: 1 as number | undefined,
  individualId: '',
  notes: '',
  annotatedBy: '',
  siteId: '',
  captureTime: '',
  cameraId: '',
})

const reviewedRecords = computed(() => records.value.filter((record) => record.annotation?.verified).length)
const pendingRecords = computed(() => records.value.length - reviewedRecords.value)
const cameras = computed(() => [...new Set(records.value.map((record) => record.cameraId).filter(Boolean))].sort() as string[])
const speciesOptions = computed(() => [...new Set(records.value.map((record) => record.annotation?.taxonName).filter(Boolean))].sort() as string[])
const filteredRecords = computed(() => {
  const search = query.value.trim().toLowerCase()
  return records.value.filter((record) => {
    if (filterMode.value === 'pending' && record.annotation?.verified) return false
    if (filterMode.value === 'reviewed' && !record.annotation?.verified) return false
    if (filterMode.value === 'empty' && !record.annotation?.isFalseTrigger) return false
    if (filterMode.value === 'detections' && record.detections.length === 0) return false
    if (filterMode.value === 'metadata' && record.captureTime && record.cameraId) return false
    if (cameraFilter.value && record.cameraId !== cameraFilter.value) return false
    if (siteFilter.value && record.siteId !== siteFilter.value) return false
    if (speciesFilter.value && record.annotation?.taxonName !== speciesFilter.value) return false
    if (startDateFilter.value && (record.captureTime || '').slice(0, 10) < startDateFilter.value) return false
    if (endDateFilter.value && (record.captureTime || '').slice(0, 10) > endDateFilter.value) return false
    return !search || `${record.fileName} ${record.filePath} ${record.cameraId || ''} ${record.annotation?.taxonName || ''} ${record.annotation?.englishName || ''}`.toLowerCase().includes(search)
  })
})
const currentRecord = computed(() => filteredRecords.value[currentIndex.value] ?? null)
const speciesPredictions = computed(() => {
  if (form.category !== 'animal') return []
  return currentRecord.value?.detections.filter(
    (detection) => detection.speciesPrediction
      && detection.speciesPrediction.confidence >= speciesConfidenceThreshold.value,
  ) ?? []
})
const visibleDetections = computed(() => {
  const detections = currentRecord.value?.detections ?? []
  if (form.category !== 'animal') return detections
  return detections.filter((detection) => {
    if (detection.category !== 'animal') return true
    const confidence = speciesNetConfidence(detection)
    return confidence !== undefined && confidence >= speciesConfidenceThreshold.value
  })
})
const unresolvedRecords = computed(() => records.value.filter((record) => !record.captureTime || !record.cameraId))
const qualityIssues = computed(() => {
  const issues: { title: string; detail: string; recordId?: string; type: string }[] = []
  for (const site of currentProject.value?.sites ?? []) {
    if (!Number.isFinite(site.lon) || !Number.isFinite(site.lat) || Math.abs(site.lon) > 180 || Math.abs(site.lat) > 90) {
      issues.push({ title: `位点 ${site.siteName} 坐标无效`, detail: '请检查经纬度是否为 WGS84。', type: 'site' })
    }
    if (!site.deploymentStart || !site.deploymentEnd) {
      issues.push({ title: `位点 ${site.siteName} 缺少布设起止时间`, detail: 'Camtrap DP 布设表要求填写布设开始和结束时间。', type: 'deployment' })
    } else if (!isExportableTimestamp(site.deploymentStart) || !isExportableTimestamp(site.deploymentEnd)) {
      issues.push({ title: `位点 ${site.siteName} 的布设时间格式无效`, detail: '请提供有效的 ISO 8601 日期时间。', type: 'deployment' })
    }
  }
  const projectTimezone = currentProject.value?.timezoneOffset
  const timestamps = [
    ...records.value.map((record) => record.captureTime),
    ...(currentProject.value?.sites ?? []).flatMap((site) => [site.deploymentStart, site.deploymentEnd]),
  ].filter((value): value is string => Boolean(value))
  const needsTimezone = timestamps.some((value) => !hasTimezoneSuffix(value))
  if (needsTimezone && !isValidTimezoneOffset(projectTimezone)) {
    issues.push({
      title: projectTimezone ? '项目时区格式无效' : '项目未设置相机时区',
      detail: '无时区的时间需要明确设置有效的 UTC 偏移；请勿猜测时区。',
      type: 'timezone',
    })
  }
  for (const record of records.value) {
    if (!record.captureTime) issues.push({ title: `${record.fileName} 缺少拍摄时间`, detail: '文件名规则未识别时间，可在审核区手动补充。', recordId: record.id, type: 'metadata' })
    else if (!isExportableTimestamp(record.captureTime)) issues.push({ title: `${record.fileName} 拍摄时间格式无效`, detail: '请检查时间是否为有效的 ISO 8601 日期时间。', recordId: record.id, type: 'metadata' })
    else if (Date.parse(record.captureTime) > Date.now() + 86400000) issues.push({ title: `${record.fileName} 拍摄时间在未来`, detail: record.captureTime, recordId: record.id, type: 'time' })
    if (record.annotation?.verified && !record.annotation.isFalseTrigger && !record.siteId) {
      issues.push({ title: `${record.fileName} 尚未绑定位点`, detail: '人工复核记录缺少位点关联。', recordId: record.id, type: 'site' })
    }
    if (record.annotation?.verified && record.annotation.category === 'animal' && !record.annotation.scientificName) {
      issues.push({ title: `${record.fileName} 缺少学名`, detail: '补充学名有助于分类学匹配和 DwC-A 导出。', recordId: record.id, type: 'taxon' })
    }
  }
  const sorted = [...records.value].filter((record) => record.cameraId && record.captureTime).sort((a, b) => a.captureTime!.localeCompare(b.captureTime!))
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]
    const current = sorted[index]
    if (previous.cameraId === current.cameraId && Math.abs(Date.parse(current.captureTime!) - Date.parse(previous.captureTime!)) < 1000) {
      issues.push({ title: `疑似重复记录：${current.fileName}`, detail: `相机 ${current.cameraId} 在 1 秒内有多张影像。`, recordId: current.id, type: 'duplicate' })
    }
  }
  const byCamera = new Map<string, ImageRecord[]>()
  for (const record of records.value) {
    if (!record.cameraId) continue
    byCamera.set(record.cameraId, [...(byCamera.get(record.cameraId) ?? []), record])
  }
  for (const [cameraId, cameraRecords] of byCamera) {
    let run: ImageRecord[] = []
    for (const record of [...cameraRecords].sort((a, b) => (a.captureTime || '').localeCompare(b.captureTime || ''))) {
      if (record.annotation?.isFalseTrigger) run.push(record)
      else {
        if (run.length >= 20) issues.push({ title: `${cameraId} 有 ${run.length} 张连续假触发`, detail: '连续空拍只作提示，不会阻止导出。', recordId: run[0].id, type: 'empty-run' })
        run = []
      }
    }
    if (run.length >= 20) issues.push({ title: `${cameraId} 有 ${run.length} 张连续假触发`, detail: '连续空拍只作提示，不会阻止导出。', recordId: run[0].id, type: 'empty-run' })
  }
  return issues
})
const mapSites = computed(() => (currentProject.value?.sites ?? []).map((site) => ({
  ...site,
  hasReviewed: records.value.some((record) => record.siteId === site.siteId && record.annotation?.verified),
})))

watch(currentRecord, (record) => {
  if (!record) {
    resetForm()
    return
  }
  const annotation = record.annotation
  form.category = annotation?.category || 'animal'
  form.taxonName = annotation?.taxonName || ''
  form.englishName = annotation?.englishName || ''
  form.scientificName = annotation?.scientificName || ''
  form.count = annotation?.count ?? 1
  form.individualId = annotation?.individualId || ''
  form.notes = annotation?.notes || ''
  form.annotatedBy = annotation?.annotatedBy || ''
  form.siteId = record.siteId || ''
  form.captureTime = record.captureTime || ''
  form.cameraId = record.cameraId || ''
})

watch([currentRecord, fileVersion], ([record]) => {
  const request = ++previewRequest
  if (currentFileUrl.value) URL.revokeObjectURL(currentFileUrl.value)
  currentFileUrl.value = ''
  currentImageAspectRatio.value = null
  if (!record) return

  void loadImageBlob(record).then((image) => {
    if (request === previewRequest && image) currentFileUrl.value = URL.createObjectURL(image)
  }).catch((error: unknown) => {
    if (request === previewRequest) showError(`无法读取原始影像「${record.fileName}」：${messageOf(error)}`)
  })
})

watch([filterMode, query, cameraFilter, siteFilter, speciesFilter, startDateFilter, endDateFilter], () => {
  currentIndex.value = 0
})

watch(imageCanvasElement, (element) => {
  imageCanvasResizeObserver?.disconnect()
  if (element) imageCanvasResizeObserver?.observe(element)
}, { flush: 'post' })

watch([view, currentProject], async () => {
  if (view.value !== 'map') {
    map?.remove()
    map = null
    return
  }
  await nextTick()
  createMap()
}, { flush: 'post' })

watch(mapSites, (sites) => {
  const source = map?.getSource('sites') as GeoJSONSource | undefined
  if (source) source.setData(toFeatureCollection(sites))
}, { deep: true })

onMounted(async () => {
  imageCanvasResizeObserver = new ResizeObserver(() => updateImageCanvasSize())
  if (imageCanvasElement.value) imageCanvasResizeObserver.observe(imageCanvasElement.value)
  if (window.wildSiftDesktop) {
    try {
      detectorUrl.value = await window.wildSiftDesktop.getDetectorUrl()
    } catch (error) {
      showError(`无法初始化本地推理服务：${messageOf(error)}`)
    }
  }
  try {
    projects.value = await listProjects()
  } catch (error) {
    showError(`无法读取本地项目：${messageOf(error)}`)
  } finally {
    loading.value = false
  }
  await refreshProjectStats()
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  imageCanvasResizeObserver?.disconnect()
  imageCanvasResizeObserver = null
  map?.remove()
  if (currentFileUrl.value) URL.revokeObjectURL(currentFileUrl.value)
  window.clearTimeout(noticeTimer)
})

async function openProject(project: Project): Promise<void> {
  currentProject.value = project
  records.value = await listImages(project.id)
  currentIndex.value = 0
  query.value = ''
  siteFilter.value = ''
  cameraFilter.value = ''
  speciesFilter.value = ''
  startDateFilter.value = ''
  endDateFilter.value = ''
  view.value = 'overview'
}

async function editSite(site: Site): Promise<void> {
  const longitude = window.prompt(`修正 ${site.siteName} 的经度（WGS84）`, String(site.lon))
  if (longitude === null) return
  const latitude = window.prompt(`修正 ${site.siteName} 的纬度（WGS84）`, String(site.lat))
  if (latitude === null) return
  const lon = Number(longitude)
  const lat = Number(latitude)
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
    showError('坐标无效。经度范围为 -180 至 180，纬度范围为 -90 至 90。')
    return
  }
  const project = currentProject.value
  if (!project) return
  const updatedProject = {
    ...project,
    sites: project.sites.map((item) => item.siteId === site.siteId ? { ...item, lon, lat } : item),
  }
  if (!await persistProject(updatedProject)) return
  currentProject.value = updatedProject
  projects.value = projects.value.map((item) => item.id === updatedProject.id ? updatedProject : item)
  map?.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 8) })
  notify(`已更新位点 ${site.siteName} 的坐标。`)
}

async function refreshProjectStats(): Promise<void> {
  const entries = await Promise.all(projects.value.map(async (project) => {
    const images = await listImages(project.id)
    return [project.id, { images: images.length, reviewed: images.filter((record) => record.annotation?.verified).length }] as const
  }))
  projectStats.value = Object.fromEntries(entries)
}

async function persistProject(project: Project): Promise<boolean> {
  try {
    await saveProject(project)
    return true
  } catch (error) {
    showError(`本地项目保存失败：${messageOf(error)}`)
    return false
  }
}

async function persistImages(images: ImageRecord[]): Promise<boolean> {
  try {
    await saveImages(images)
    return true
  } catch (error) {
    showError(`本地影像元数据保存失败：${messageOf(error)}`)
    return false
  }
}

function resetForm(): void {
  form.category = 'animal'
  form.taxonName = ''
  form.englishName = ''
  form.scientificName = ''
  form.count = 1
  form.individualId = ''
  form.notes = ''
  form.annotatedBy = ''
  form.siteId = ''
  form.captureTime = ''
  form.cameraId = ''
}

async function createProject(): Promise<void> {
  const name = projectForm.name.trim()
  if (!name) {
    showError('请填写项目名称。')
    return
  }
  const project: Project = {
    id: crypto.randomUUID(),
    name,
    lead: projectForm.lead.trim(),
    year: Number(projectForm.year),
    region: projectForm.region.trim(),
    notes: projectForm.notes.trim(),
    createdAt: new Date().toISOString(),
    sites: projectForm.sites,
    timezoneOffset: projectForm.timezoneOffset || undefined,
    samplingDesign: projectForm.samplingDesign,
  }
  if (!await persistProject(project)) return
  projects.value = [project, ...projects.value]
  projectStats.value[project.id] = { images: 0, reviewed: 0 }
  projectForm.name = ''
  projectForm.lead = ''
  projectForm.region = ''
  projectForm.notes = ''
  projectForm.sites = []
  projectForm.timezoneOffset = ''
  projectForm.samplingDesign = 'opportunistic'
  showProjectForm.value = false
  await openProject(project)
  notify(window.wildSiftDesktop
    ? '项目数据保存在本机应用；影像原图仍在原位置。'
    : '项目数据只保存在当前浏览器。')
}

async function loadSiteList(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    const sites = parseSitesCsv(await file.text())
    if (showProjectForm.value || !currentProject.value) {
      projectForm.sites = sites
    } else {
      const updatedProject = { ...currentProject.value, sites }
      if (!await persistProject(updatedProject)) return
      currentProject.value = updatedProject
      projects.value = projects.value.map((project) => project.id === updatedProject.id ? updatedProject : project)
    }
    notify(`已读取 ${sites.length} 个位点。`)
  } catch (error) {
    showError(messageOf(error))
  }
  ;(event.target as HTMLInputElement).value = ''
}

async function downloadSiteCsvSample(): Promise<void> {
  const contents = [
    'siteId,siteName,lon,lat,habitat,deploymentStart,deploymentEnd',
    'SAMPLE-01,示例位点01,104.1000,30.7000,林缘,2025-07-12T08:00:00+08:00,2025-08-12T08:00:00+08:00',
    'SAMPLE-02,示例位点02,104.1200,30.7100,溪流旁,2025-07-12T08:00:00+08:00,2025-08-12T08:00:00+08:00',
  ].join('\r\n')
  try {
    const { download } = await import('./exports')
    download(
      new Blob(['\uFEFF', contents], { type: 'text/csv;charset=utf-8' }),
      'wild-sift-site-sample.csv',
    )
    notify('已下载位点 CSV 样例；请替换示例坐标和布设时间后再导入。')
  } catch (error) {
    showError(`下载位点 CSV 样例失败：${messageOf(error)}`)
  }
}

async function onFilesSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  await importImages(Array.from(input.files ?? []))
  input.value = ''
}

async function onFilesDropped(event: DragEvent): Promise<void> {
  event.preventDefault()
  await importImages(Array.from(event.dataTransfer?.files ?? []))
}

async function importImages(files: File[]): Promise<void> {
  if (!currentProject.value || files.length === 0) return
  const validFiles = files.filter((file) => /\.(jpe?g)$/i.test(file.name) || file.type === 'image/jpeg')
  if (!validFiles.length) {
    showError('没有找到 JPG/JPEG 影像。')
    return
  }
  const sources: { file: File; path: string; localFilePath?: string }[] = []
  for (const file of validFiles) {
    let localFilePath: string | undefined
    if (window.wildSiftDesktop) {
      try {
        localFilePath = window.wildSiftDesktop.getPathForFile(file)
      } catch (error) {
        showError(`无法读取影像的本机路径：${messageOf(error)}`)
        return
      }
      if (!localFilePath) {
        showError(`无法读取影像「${file.name}」的本机路径。`)
        return
      }
    }
    sources.push({
      file,
      path: file.webkitRelativePath || file.name,
      localFilePath,
    })
  }

  const selectedRecordId = currentRecord.value?.id
  const known = new Map(records.value.map((record) => [record.filePath.toLowerCase(), record]))
  const additions: ImageRecord[] = []
  const updates: ImageRecord[] = []
  let reattached = 0
  for (const source of sources) {
    const old = known.get(source.path.toLowerCase())
    if (old) {
      localFiles.set(old.id, source.file)
      if (source.localFilePath && source.localFilePath !== old.localFilePath) {
        updates.push({ ...old, localFilePath: source.localFilePath })
      }
      reattached += 1
    } else {
      const record = makeImageRecord(source.file.name, currentProject.value.id, source.path)
      if (source.localFilePath) record.localFilePath = source.localFilePath
      additions.push(record)
      localFiles.set(record.id, source.file)
    }
  }
  fileVersion.value += 1
  if (additions.length || updates.length) {
    if (!await persistImages([...updates, ...additions])) {
      for (const record of additions) localFiles.delete(record.id)
      return
    }
    const updatedById = new Map([...updates, ...additions].map((record) => [record.id, record]))
    records.value = [...records.value.map((record) => updatedById.get(record.id) ?? record), ...additions]
      .sort((a, b) => (a.captureTime || '').localeCompare(b.captureTime || ''))
    projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
  }
  const selectedIndex = reattached && selectedRecordId
    ? filteredRecords.value.findIndex((record) => record.id === selectedRecordId)
    : -1
  currentIndex.value = selectedIndex >= 0 ? selectedIndex : 0
  view.value = 'review'
  const persistenceNote = window.wildSiftDesktop
    ? '应用只保存本机路径，原图仍在原位置。'
    : '原图不会上传或写入数据库。'
  if (reattached) {
    notify(additions.length
      ? `已重新关联 ${reattached} 张影像，并新增 ${additions.length} 张；${persistenceNote}`
      : `已重新关联 ${reattached} 张影像，可恢复预览；${persistenceNote}`)
  } else {
    notify(`${validFiles.length} 张影像已载入；${persistenceNote}`)
  }
}

function hasImageSource(record: ImageRecord): boolean {
  return localFiles.has(record.id) || Boolean(record.localFilePath && window.wildSiftDesktop)
}

async function loadImageBlob(record: ImageRecord): Promise<Blob | undefined> {
  const file = localFiles.get(record.id)
  if (file) return file
  if (!record.localFilePath || !window.wildSiftDesktop) return undefined
  const bytes = await window.wildSiftDesktop.readImage(record.localFilePath)
  const imageBuffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(imageBuffer).set(bytes)
  return new Blob([imageBuffer], { type: 'image/jpeg' })
}

function imageUnavailableHint(record: ImageRecord): string {
  return record.localFilePath
    ? `${record.fileName} · 原图路径不可用，可能已移动或磁盘未连接；请重新选择以关联`
    : `${record.fileName} · 请按导入时相同方式重新选择文件或文件夹`
}

async function saveAnnotation(moveNext = false): Promise<void> {
  const record = currentRecord.value
  if (!record) return
  const previousIndex = currentIndex.value
  const nextRecordId = filteredRecords.value[previousIndex + 1]?.id
  const annotation: Annotation = {
    verified: true,
    isFalseTrigger: form.category === 'false-trigger',
    category: form.category,
    taxonName: form.taxonName.trim() || undefined,
    englishName: form.englishName.trim() || undefined,
    scientificName: form.scientificName.trim() || undefined,
    count: form.count || undefined,
    individualId: form.individualId.trim() || undefined,
    notes: form.notes.trim() || undefined,
    annotatedBy: form.annotatedBy.trim() || '未填写',
    annotatedAt: new Date().toISOString(),
  }
  const updated = {
    ...record,
    captureTime: form.captureTime || undefined,
    cameraId: form.cameraId.trim() || undefined,
    siteId: form.siteId || undefined,
    annotation,
    status: 'reviewed' as const,
  }
  if (!await persistImages([updated])) return
  records.value = records.value.map((item) => item.id === record.id ? updated : item)
  if (currentProject.value) {
    projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
  }
  if (moveNext) {
    const nextIndex = nextRecordId ? filteredRecords.value.findIndex((item) => item.id === nextRecordId) : -1
    currentIndex.value = nextIndex >= 0 ? nextIndex : Math.min(previousIndex, filteredRecords.value.length - 1)
  }
  else notify('标注已保存在本地。')
}

async function bindSiteToAll(): Promise<void> {
  if (!siteFilter.value) {
    showError('请先在位点筛选器中选择目标位点。')
    return
  }
  const selected = filteredRecords.value
  const updated = selected.map((record) => ({ ...record, siteId: siteFilter.value }))
  if (!await persistImages(updated)) return
  records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
  notify(`已为 ${updated.length} 张筛选影像绑定位点。`)
}

async function batchMarkFalseTrigger(): Promise<void> {
  const targets = filteredRecords.value
  if (!targets.length || !window.confirm(`将筛选出的 ${targets.length} 张影像批量标记为假触发并审核？`)) return
  const timestamp = new Date().toISOString()
  const updated = targets.map((record) => ({
    ...record,
    annotation: {
      verified: true,
      isFalseTrigger: true,
      category: 'false-trigger' as const,
      annotatedBy: form.annotatedBy.trim() || '未填写',
      annotatedAt: timestamp,
    },
    status: 'reviewed' as const,
  }))
  if (!await persistImages(updated)) return
  records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
  if (currentProject.value) {
    projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
  }
  notify(`已将 ${updated.length} 张影像标记为假触发。`)
}

async function batchClearAnnotations(): Promise<void> {
  const targets = filteredRecords.value.filter((record) => record.annotation)
  if (!targets.length || !window.confirm(`清除筛选结果中 ${targets.length} 张影像的标注？此操作无法撤销。`)) return
  const updated = targets.map((record) => ({
    ...record,
    annotation: null,
    status: record.detections.length ? 'detected' as const : 'unprocessed' as const,
  }))
  if (!await persistImages(updated)) return
  records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
  if (currentProject.value) {
    projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
  }
  notify(`已清除 ${updated.length} 张影像的标注。`)
}

async function batchEditNotes(): Promise<void> {
  const targets = filteredRecords.value.filter((record) => record.annotation)
  if (!targets.length) return
  const notes = window.prompt(`为筛选结果中的 ${targets.length} 条已标注影像设置备注：`, '')
  if (notes === null) return
  const updated = targets.map((record) => ({
    ...record,
    annotation: { ...record.annotation!, notes: notes.trim() || undefined },
  }))
  if (!await persistImages(updated)) return
  records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
  notify(`已更新 ${updated.length} 条影像的备注。`)
}

async function runDetection(targets: ImageRecord[] = currentRecord.value ? [currentRecord.value] : []): Promise<void> {
  if (!targets.length) return
  if (busy.value) {
    showError('当前推理任务尚未结束。')
    return
  }
  busy.value = true
  detectionPaused.value = false
  detectionCancelled.value = false
  detectionProgress.value = 0
  detectionTotal.value = targets.length
  failedDetectionIds.value = []
  for (const record of targets) {
    if (detectionCancelled.value) break
    while (detectionPaused.value && !detectionCancelled.value) await new Promise((resolve) => window.setTimeout(resolve, 200))
    if (detectionCancelled.value) break
    if (!hasImageSource(record)) {
      failedDetectionIds.value.push(record.id)
      detectionProgress.value += 1
      continue
    }
    try {
      const image = await loadImageBlob(record)
      if (!image) {
        failedDetectionIds.value.push(record.id)
        detectionProgress.value += 1
        continue
      }
      const response = await fetch(`${detectorUrl.value.replace(/\/+$/, '')}/api/detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: image,
      })
      if (!response.ok) throw new Error(await response.text() || `HTTP ${response.status}`)
      const result = await response.json() as { detections?: ImageRecord['detections'] }
      if (!Array.isArray(result.detections)) throw new Error('推理服务返回了无效结果。')
      const targetCategory = record.id === currentRecord.value?.id
        ? form.category
        : record.annotation?.category ?? 'animal'
      const confidenceThreshold = targetCategory === 'animal' ? speciesConfidenceThreshold.value : 0
      const detections = result.detections.filter((item) => {
        if (targetCategory !== 'animal' || item.category !== 'animal') return true
        const confidence = speciesNetConfidence(item)
        return confidence !== undefined && Number.isFinite(confidence) && confidence >= confidenceThreshold
      })
      const updated: ImageRecord = { ...record, detections, status: 'detected' }
      if (!await persistImages([updated])) {
        failedDetectionIds.value.push(record.id)
        detectionProgress.value += 1
        continue
      }
      records.value = records.value.map((item) => item.id === record.id ? updated : item)
    } catch (error) {
      failedDetectionIds.value.push(record.id)
      if (failedDetectionIds.value.length === 1) showError(`推理失败：${messageOf(error)}`)
    }
    detectionProgress.value += 1
  }
  busy.value = false
  if (detectionCancelled.value) notify('推理任务已取消，已完成结果已保存。')
  else if (!failedDetectionIds.value.length) notify(`推理完成：${detectionProgress.value} / ${detectionTotal.value}。`)
  else if (failedDetectionIds.value.length > 1) showError(`${failedDetectionIds.value.length} 张影像推理失败，可重试。`)
}

function applySpeciesSuggestion(detection: Detection): void {
  const suggestion = detection.speciesPrediction
  if (!suggestion) return
  const chineseName = chineseSpeciesName(suggestion)
  form.category = 'animal'
  form.taxonName = chineseName || ''
  form.englishName = englishSpeciesName(suggestion)
  form.scientificName = suggestion.scientificName || ''
  notify(chineseName
    ? '已填入中文俗名、英文俗名和学名；请人工核验后再保存。'
    : '已填入英文俗名和学名；本地词表暂无中文名，请手动补充。')
}

function detectionLabel(detection: Detection): string {
  if (form.category !== 'animal' || detection.category !== 'animal') {
    return detectionCategoryNames[detection.category]
  }

  const annotationNames = [form.taxonName.trim(), form.englishName.trim()].filter(Boolean)
  if (annotationNames.length) return annotationNames.join(' / ')

  const speciesPrediction = detection.speciesPrediction
  return speciesPrediction && speciesPrediction.confidence >= speciesConfidenceThreshold.value
    ? bilingualSpeciesName(speciesPrediction)
    : detectionCategoryNames.animal
}

function speciesNetConfidence(detection: Detection): number | undefined {
  if (typeof detection.speciesNetConfidence === 'number' && Number.isFinite(detection.speciesNetConfidence)) {
    return detection.speciesNetConfidence
  }
  if (detection.category === 'animal' && detection.speciesPrediction) {
    return detection.speciesPrediction.confidence
  }
  return undefined
}

function detectorConfidence(detection: Detection): number | undefined {
  const confidence = detection.detectorConfidence ?? detection.confidence
  return typeof confidence === 'number' && Number.isFinite(confidence) ? confidence : undefined
}

function detectionOverlayLabel(detection: Detection): string {
  const label = detectionLabel(detection)
  const confidence = form.category === 'animal' && detection.category === 'animal'
    ? speciesNetConfidence(detection)
    : detectorConfidence(detection)
  return confidence === undefined ? label : `${label} ${confidencePercent(confidence)}`
}

async function checkDetector(): Promise<void> {
  try {
    const response = await fetch(`${detectorUrl.value.replace(/\/+$/, '')}/api/health`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const health = await response.json() as { ok?: boolean; model_version?: string }
    notify(health.ok ? `推理服务已连接：${health.model_version || '模型就绪'}` : '推理服务未就绪。')
  } catch (error) {
    showError(`无法连接本地推理服务：${messageOf(error)}`)
  }
}

function goToNext(): void {
  currentIndex.value = Math.min(currentIndex.value + 1, filteredRecords.value.length - 1)
}

function goToPrevious(): void {
  currentIndex.value = Math.max(currentIndex.value - 1, 0)
}

function goToRecord(recordId?: string): void {
  if (!recordId) return
  const index = filteredRecords.value.findIndex((record) => record.id === recordId)
  if (index >= 0) currentIndex.value = index
  view.value = 'review'
}

function updateImageAspectRatio(event: Event): void {
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement) || !image.naturalWidth || !image.naturalHeight) return
  currentImageAspectRatio.value = image.naturalWidth / image.naturalHeight
  updateImageCanvasSize()
}

function updateImageCanvasSize(): void {
  const bounds = imageCanvasElement.value?.getBoundingClientRect()
  if (!bounds) return
  imageCanvasSize.value = { width: bounds.width, height: bounds.height }
}

function onKeydown(event: KeyboardEvent): void {
  if (view.value !== 'review' || showProjectForm.value || isEditingTarget(event.target)) return
  if (event.code === 'Space') {
    event.preventDefault()
    void saveAnnotation(true)
  } else if (event.key.toLowerCase() === 'd') {
    form.category = 'false-trigger'
    void saveAnnotation(true)
  } else if (event.key.toLowerCase() === 'a') {
    form.category = 'animal'
    document.getElementById('taxon-name')?.focus()
  } else if (event.key.toLowerCase() === 'p') {
    form.category = 'person'
  } else if (event.key.toLowerCase() === 'v') {
    form.category = 'vehicle'
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    goToPrevious()
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    goToNext()
  } else if (event.key.toLowerCase() === 's') {
    event.preventDefault()
    void saveAnnotation()
  }
}

function isEditingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName))
}

async function deleteCurrentProject(): Promise<void> {
  const project = currentProject.value
  if (!project || !window.confirm(`确定删除项目「${project.name}」及其全部本地元数据吗？原始影像文件不会被删除。`)) return
  try {
    await deleteProject(project.id)
  } catch (error) {
    showError(`删除项目失败：${messageOf(error)}`)
    return
  }
  projects.value = projects.value.filter((item) => item.id !== project.id)
  currentProject.value = null
  records.value = []
  view.value = 'overview'
  notify('项目及其本地元数据已删除。')
}

async function deleteCurrentImage(): Promise<void> {
  const record = currentRecord.value
  const project = currentProject.value
  if (!record || !project) return
  if (busy.value) {
    showError('推理任务运行期间不能删除影像。')
    return
  }
  if (!window.confirm(`确定删除「${record.fileName}」的本地记录、检测结果和标注吗？原始影像文件不会被删除。`)) return

  try {
    await deleteImageRecord(record.id)
  } catch (error) {
    showError(`删除影像记录失败：${messageOf(error)}`)
    return
  }

  localFiles.delete(record.id)
  failedDetectionIds.value = failedDetectionIds.value.filter((id) => id !== record.id)
  records.value = records.value.filter((item) => item.id !== record.id)
  currentIndex.value = Math.max(0, Math.min(currentIndex.value, filteredRecords.value.length - 1))
  projectStats.value[project.id] = { images: records.value.length, reviewed: reviewedRecords.value }
  notify('影像记录及其检测结果和标注已删除；原始影像文件未删除。')
}

async function loadDemoProject(): Promise<void> {
  const project: Project = {
    id: crypto.randomUUID(),
    name: '山地森林红外相机调查 · 演示',
    lead: 'Wild Sift Demo',
    year: 2025,
    region: '示例保护地 · 北部样区',
    notes: '合成演示元数据，不含真实保护区影像。',
    createdAt: new Date().toISOString(),
    sites: [
      { siteId: 'ST-01', siteName: '溪谷林道', lon: 104.12, lat: 29.61, habitat: '常绿阔叶林', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
      { siteId: 'ST-02', siteName: '山脊鞍部', lon: 104.28, lat: 29.73, habitat: '针阔混交林', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
      { siteId: 'ST-03', siteName: '竹林边缘', lon: 104.42, lat: 29.55, habitat: '竹林', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
      { siteId: 'ST-04', siteName: '河岸兽径', lon: 104.34, lat: 29.43, habitat: '河谷灌丛', deploymentStart: '2025-07-12T00:00:00Z', deploymentEnd: '2025-07-15T23:59:59Z' },
    ],
    timezoneOffset: 'Z',
    samplingDesign: 'opportunistic',
  }
  const demoRecords: ImageRecord[] = Array.from({ length: 28 }, (_, index) => {
    const time = new Date(Date.UTC(2025, 6, 12 + Math.floor(index / 8), 3 + index % 12, (index * 7) % 60))
    const animal = index % 5 !== 0
    const reviewed = index % 4 !== 1
    const site = project.sites[index % project.sites.length]
    const annotation: Annotation | null = reviewed ? {
      verified: true,
      isFalseTrigger: !animal,
      category: animal ? 'animal' : 'false-trigger',
      taxonName: animal ? ['豹猫', '赤麂', '野猪', '中华鬣羚'][index % 4] : undefined,
      englishName: animal ? ['leopard cat', 'Indian muntjac', 'wild boar', 'Chinese serow'][index % 4] : undefined,
      scientificName: animal ? ['Prionailurus bengalensis', 'Muntiacus vaginalis', 'Sus scrofa', 'Capricornis milneedwardsii'][index % 4] : undefined,
      count: animal ? (index % 3) + 1 : undefined,
      individualId: undefined,
      notes: animal ? '沿兽径快速通过' : '树枝摆动导致触发',
      annotatedBy: '演示标注员',
      annotatedAt: time.toISOString(),
    } : null
    return {
      id: crypto.randomUUID(),
      projectId: project.id,
      fileName: `CAM${String(index % 4 + 1).padStart(2, '0')}_${time.toISOString().replaceAll(/[-:TZ.]/g, '').slice(0, 14)}.JPG`,
      filePath: `CAM${String(index % 4 + 1).padStart(2, '0')}/2025-07/${String(index).padStart(4, '0')}.JPG`,
      captureTime: time.toISOString().slice(0, 19),
      cameraId: `CAM${String(index % 4 + 1).padStart(2, '0')}`,
      siteId: site.siteId,
      detections: animal ? [{ bbox: [0.2, 0.18, 0.75, 0.82], category: 'animal', speciesNetConfidence: 0.72 + (index % 20) / 100 }] : [],
      annotation,
      status: reviewed ? 'reviewed' : 'detected',
      importedAt: new Date().toISOString(),
    }
  })
  await importProject(project, demoRecords)
  projects.value = [project, ...projects.value]
  projectStats.value[project.id] = { images: demoRecords.length, reviewed: demoRecords.filter((record) => record.annotation?.verified).length }
  await openProject(project)
  notify('演示项目已载入；这是用于体验流程的合成元数据。')
}

async function restoreBackup(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    const payload = JSON.parse(await file.text()) as { format?: string; schemaVersion?: number; project?: Project; images?: ImageRecord[] }
    if (payload.format !== 'wild-sift-project' || payload.schemaVersion !== 1 || !payload.project || !Array.isArray(payload.images)) {
      throw new Error('备份格式或版本不受支持。')
    }
    await importProject(payload.project, payload.images)
    const project = payload.project
    projects.value = [project, ...projects.value.filter((item) => item.id !== project.id)]
    await openProject(project)
    await refreshProjectStats()
    notify('项目备份已恢复。请重新选择原始影像以恢复预览和推理；备份不包含本机路径。')
  } catch (error) {
    showError(`备份导入失败：${messageOf(error)}`)
  }
  ;(event.target as HTMLInputElement).value = ''
}

function loadMapRuntime(): Promise<typeof import('maplibre-gl')> {
  if (!mapRuntimePromise) {
    mapRuntimePromise = Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
      import('pmtiles'),
    ]).then(([maplibregl, worker, pmtiles]) => {
      maplibregl.setWorkerUrl(worker.default)
      pmtilesProtocol = new pmtiles.Protocol()
      maplibregl.addProtocol('pmtiles', pmtilesProtocol.tile)
      return maplibregl
    }).catch((error: unknown) => {
      mapRuntimePromise = null
      throw error
    })
  }
  return mapRuntimePromise
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function pmtilesVectorLayerIds(metadata: unknown): string[] {
  if (!isObjectRecord(metadata) || !Array.isArray(metadata.vector_layers)) return []
  return metadata.vector_layers.flatMap((layer) =>
    isObjectRecord(layer) && typeof layer.id === 'string' ? [layer.id] : [],
  )
}

function pmtilesAttribution(metadata: unknown, isProtomapsBasemap: boolean): string {
  if (isObjectRecord(metadata) && typeof metadata.attribution === 'string' && metadata.attribution.trim()) {
    const attribution = metadata.attribution
      .replace(/<[^>]*>/g, ' ')
      .replace(/&copy;|&#169;/gi, '©')
      .replace(/&amp;/gi, '&')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return isProtomapsBasemap && !attribution.toLowerCase().includes('protomaps')
      ? `${attribution} · © Protomaps`
      : attribution
  }
  return isProtomapsBasemap
    ? '© Protomaps · © OpenStreetMap contributors'
    : '请遵循 PMTiles 文件的数据署名要求。'
}

function genericVectorLayers(sourceLayers: string[]): MapStyleLayer[] {
  const fillLayers: MapStyleLayer[] = []
  const lineLayers: MapStyleLayer[] = []
  const pointLayers: MapStyleLayer[] = []
  sourceLayers.forEach((sourceLayer, index) => {
    const id = `offline-${index}-${sourceLayer.replace(/[^a-zA-Z0-9_-]/g, '-')}`
    const lowerName = sourceLayer.toLowerCase()
    const waterLayer = /water|lake|ocean|river/.test(lowerName)
    const greenLayer = /earth|landcover|landuse|forest|wood|park|grass/.test(lowerName)
    fillLayers.push({
      id: `${id}-fill`,
      type: 'fill',
      source: 'offline-basemap',
      'source-layer': sourceLayer,
      filter: ['==', '$type', 'Polygon'],
      paint: {
        'fill-color': waterLayer ? '#c3dce6' : greenLayer ? '#d9e7d2' : '#e8e5dc',
        'fill-opacity': 0.9,
        'fill-outline-color': '#cbd3c8',
      },
    })
    lineLayers.push({
      id: `${id}-line`,
      type: 'line',
      source: 'offline-basemap',
      'source-layer': sourceLayer,
      filter: ['==', '$type', 'LineString'],
      paint: {
        'line-color': waterLayer ? '#91bdcc' : '#b4aa95',
        'line-width': 1.2,
      },
    })
    pointLayers.push({
      id: `${id}-point`,
      type: 'circle',
      source: 'offline-basemap',
      'source-layer': sourceLayer,
      filter: ['==', '$type', 'Point'],
      paint: {
        'circle-radius': 3,
        'circle-color': '#71856f',
        'circle-stroke-width': 1,
        'circle-stroke-color': '#fff',
      },
    })
  })
  return [...fillLayers, ...lineLayers, ...pointLayers]
}

function basemapLabelLayer(layer: MapStyleLayer): MapStyleLayer | undefined {
  if (layer.type !== 'symbol') return layer
  if (!layer.layout?.['text-field']) return undefined
  const layout = { ...layer.layout }
  delete layout['icon-image']
  delete layout['icon-size']
  delete layout['icon-padding']
  delete layout['icon-rotation-alignment']
  delete layout['icon-rotate']
  return { ...layer, layout }
}

async function createMapStyle(): Promise<MapStyle> {
  const sources: MapStyle['sources'] = {}
  const layers: MapStyle['layers'] = [
    { id: 'background', type: 'background', paint: { 'background-color': '#eef2ea' } },
  ]
  const style: MapStyle = { version: 8, sources, layers }
  const localMap = localPMTilesMap.value
  if (!localMap) return style

  const url = `pmtiles://${localMap.archiveKey}`
  const { TileType } = await import('pmtiles')
  if ([TileType.Png, TileType.Jpeg, TileType.Webp, TileType.Avif].includes(localMap.tileType)) {
    sources['offline-basemap'] = {
      type: 'raster',
      url,
      tileSize: 256,
      attribution: localMap.attribution,
    }
    layers.push({ id: 'offline-raster', type: 'raster', source: 'offline-basemap' })
  } else {
    const sourceId = localMap.isProtomapsBasemap ? 'protomaps' : 'offline-basemap'
    sources[sourceId] = { type: 'vector', url, attribution: localMap.attribution }
    if (localMap.isProtomapsBasemap) {
      const { layers: basemapLayers, namedFlavor } = await import('@protomaps/basemaps')
      const fontBaseUrl = new URL(`${import.meta.env.BASE_URL}fonts/`, window.location.href).href
      style.glyphs = `${fontBaseUrl}{fontstack}/{range}.pbf`
      layers.push(
        ...basemapLayers(sourceId, namedFlavor('light'), { lang: 'zh' })
          .filter((layer) => layer.id !== 'background')
          .flatMap((layer) => {
            const labelLayer = basemapLabelLayer(layer)
            return labelLayer ? [labelLayer] : []
          }),
      )
    } else {
      layers.push(...genericVectorLayers(localMap.vectorLayerIds))
    }
  }
  return style
}

async function refreshMap(): Promise<void> {
  if (view.value !== 'map') return
  map?.remove()
  map = null
  await nextTick()
  await createMap()
}

async function inspectPMTilesFile(file: File, isDefault: boolean): Promise<LocalPMTilesMap> {
  if (!/\.pmtiles$/i.test(file.name)) {
    throw new Error('请选择 .pmtiles 格式的离线地图文件。')
  }
  await loadMapRuntime()
  const { FileSource, PMTiles, TileType } = await import('pmtiles')
  const fileSource = new FileSource(file)
  const archiveKey = `local-${crypto.randomUUID()}`
  const archive = new PMTiles({
    getKey: () => archiveKey,
    getBytes: (offset, length) => fileSource.getBytes(offset, length),
  })
  const header = await archive.getHeader()
  const isRaster = [TileType.Png, TileType.Jpeg, TileType.Webp, TileType.Avif].includes(header.tileType)
  const isVector = header.tileType === TileType.Mvt
  if (!isRaster && !isVector) {
    throw new Error(header.tileType === TileType.Mlt
      ? '当前地图渲染器暂不支持 MLT 瓦片，请选择栅格瓦片或 MVT 矢量瓦片。'
      : '该 PMTiles 文件不是支持的栅格或 MVT 矢量地图瓦片。')
  }
  const metadata = header.jsonMetadataLength ? await archive.getMetadata() : undefined
  const vectorLayerIds = isVector ? pmtilesVectorLayerIds(metadata) : []
  if (isVector && !vectorLayerIds.length) {
    throw new Error('矢量 PMTiles 缺少 vector_layers 元数据，无法自动绘制。')
  }
  const layerSet = new Set(vectorLayerIds)
  const isProtomapsBasemap = ['earth', 'landcover', 'landuse', 'roads', 'water', 'buildings']
    .every((layer) => layerSet.has(layer))
  return {
    fileName: file.name,
    isDefault,
    archiveKey,
    archive,
    header,
    tileType: header.tileType,
    vectorLayerIds,
    isProtomapsBasemap,
    attribution: pmtilesAttribution(metadata, isProtomapsBasemap),
  }
}

function activatePMTilesMap(selectedMap: LocalPMTilesMap): void {
  if (!pmtilesProtocol) throw new Error('PMTiles 协议尚未初始化。')
  const previousMap = localPMTilesMap.value
  if (previousMap) pmtilesProtocol.tiles.delete(previousMap.archiveKey)
  localPMTilesMap.value = selectedMap
  pmtilesProtocol.add(selectedMap.archive)
}

async function loadDefaultPMTiles(): Promise<void> {
  if (defaultPMTilesAttempted || localPMTilesMap.value) return
  defaultPMTilesAttempted = true
  defaultPMTilesLoading.value = true
  try {
    const url = new URL(`${import.meta.env.BASE_URL}default-china.pmtiles`, window.location.href)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${url.pathname}`)
    const file = new File([await response.blob()], 'default-china.pmtiles', { type: 'application/octet-stream' })
    activatePMTilesMap(await inspectPMTilesFile(file, true))
  } catch (error) {
    defaultPMTilesAttempted = false
    throw error
  } finally {
    defaultPMTilesLoading.value = false
  }
}

async function loadLocalMap(event: Event): Promise<void> {
  const input = event.currentTarget
  if (!(input instanceof HTMLInputElement)) return
  const file = input.files?.[0]
  if (!file) return

  try {
    if (defaultPMTilesLoading.value) throw new Error('默认离线地图仍在加载，请稍后再试。')
    activatePMTilesMap(await inspectPMTilesFile(file, false))
    defaultPMTilesAttempted = true
    await refreshMap()
    if (map) notify(`已加载本地 PMTiles 地图：${file.name}`)
  } catch (error) {
    showError(`本地地图加载失败：${messageOf(error)}`)
  } finally {
    input.value = ''
  }
}

async function clearLocalMap(): Promise<void> {
  const previousMap = localPMTilesMap.value
  if (!previousMap) return
  localPMTilesMap.value = null
  pmtilesProtocol?.tiles.delete(previousMap.archiveKey)
  await refreshMap()
  if (map) notify('本地底图已卸载。')
}

async function createMap(): Promise<void> {
  if (!mapElement.value || map) return
  try {
    if (!localPMTilesMap.value && !defaultPMTilesAttempted) {
      try {
        await loadDefaultPMTiles()
      } catch (error) {
        showError(`默认离线地图加载失败：${messageOf(error)}`)
      }
    }
    const maplibregl = await loadMapRuntime()
    const localMapCenter = localPMTilesMap.value?.header
    const projectSite = currentProject.value?.sites.find((site) => {
      if (!localMapCenter) return true
      return site.lon >= localMapCenter.minLon
        && site.lon <= localMapCenter.maxLon
        && site.lat >= localMapCenter.minLat
        && site.lat <= localMapCenter.maxLat
    })
    const defaultMapHeader = localPMTilesMap.value?.isDefault ? localPMTilesMap.value.header : null
    const requestedZoom = projectSite
      ? Math.min(7, localMapCenter?.maxZoom ?? 7)
      : localMapCenter?.centerZoom ?? 4
    const style = await createMapStyle()
    if (!mapElement.value || map) return
    map = new maplibregl.Map({
      container: mapElement.value,
      style,
      center: projectSite
        ? [projectSite.lon, projectSite.lat]
        : localMapCenter
          ? [localMapCenter.centerLon, localMapCenter.centerLat]
          : [104.1, 30.7],
      zoom: defaultMapHeader
        ? Math.min(defaultMapHeader.maxZoom, Math.max(defaultMapHeader.minZoom, requestedZoom))
        : requestedZoom,
      minZoom: defaultMapHeader?.minZoom,
      maxZoom: defaultMapHeader ? DEFAULT_MAP_MAX_ZOOM : undefined,
      attributionControl: false,
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    map.on('load', () => {
      if (!map) return
      map.addSource('sites', { type: 'geojson', data: toFeatureCollection(mapSites.value) })
      map.addLayer({
        id: 'site-points',
        type: 'circle',
        source: 'sites',
        paint: {
          'circle-radius': 9,
          'circle-color': ['case', ['get', 'hasReviewed'], '#37634d', '#d2a15c'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      })
      map.on('click', 'site-points', (event) => {
        const feature = event.features?.[0]
        const siteId = feature?.properties?.siteId
        if (typeof siteId === 'string') {
          selectedSite.value = siteId
          siteFilter.value = siteId
          view.value = 'review'
        }
      })
      map.on('mouseenter', 'site-points', () => { if (map) map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', 'site-points', () => { if (map) map.getCanvas().style.cursor = '' })
    })
  } catch (error) {
    showError(`地图初始化失败：${messageOf(error)}`)
  }
}

function toFeatureCollection(sites: typeof mapSites.value): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: sites.map((site) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [site.lon, site.lat] },
      properties: { siteId: site.siteId, siteName: site.siteName, hasReviewed: site.hasReviewed },
    })),
  }
}

function focusSite(site: Site): void {
  selectedSite.value = site.siteId
  const activeMap = map
  if (activeMap) activeMap.flyTo({ center: [site.lon, site.lat], zoom: Math.max(activeMap.getZoom(), 8) })
}

async function exportSafely(kind: 'camtrap' | 'dwca' | 'excel' | 'backup'): Promise<void> {
  if (!currentProject.value) return
  try {
    const { exportBackup, exportCamtrap, exportDwca, exportWorkbook } = await import('./exports')
    if (kind === 'camtrap') await exportCamtrap(currentProject.value, records.value)
    else if (kind === 'dwca') await exportDwca(currentProject.value, records.value)
    else if (kind === 'excel') await exportWorkbook(currentProject.value, records.value)
    else await exportBackup(currentProject.value, records.value)
    notify('导出文件已生成；包内不包含原始影像。')
  } catch (error) {
    showError(`导出失败：${messageOf(error)}`)
  }
}

function notify(message: string): void {
  errorMessage.value = ''
  notice.value = message
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { notice.value = '' }, 5000)
}

function showError(message: string): void {
  notice.value = ''
  errorMessage.value = message
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { errorMessage.value = '' }, 8000)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isExportableTimestamp(value: string): boolean {
  return isValidIsoDateTime(value)
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' }).format(new Date(value))
}

function formatTime(value?: string): string {
  if (!value) return '未解析'
  return value.replace('T', ' ')
}

function confidencePercent(value: number): string {
  return `${Math.round(value * 100)}%`
}

const navItems: { key: View; label: string; symbol: string }[] = [
  { key: 'overview', label: '项目概览', symbol: '◫' },
  { key: 'review', label: '影像审核', symbol: '▧' },
  { key: 'map', label: '位点地图', symbol: '⌖' },
  { key: 'quality', label: '数据质控', symbol: '✓' },
  { key: 'export', label: '数据导出', symbol: '⇧' },
]
</script>

<template>
  <div class="app-shell" :class="{ 'sidebar-collapsed': sidebarCollapsed }">
    <aside class="sidebar">
      <a class="brand" href="#" aria-label="Wild Sift" @click.prevent="currentProject = null; view = 'overview'">
        <img class="brand-mark" src="../assets/wild-sift.png" alt="" />
        <span><b>Wild Sift</b><small>CAMERA TRAP WORKSPACE</small></span>
      </a>
      <button
        class="sidebar-toggle"
        :aria-label="sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'"
        :aria-expanded="!sidebarCollapsed"
        :title="sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'"
        @click="sidebarCollapsed = !sidebarCollapsed"
      ><span aria-hidden="true">{{ sidebarCollapsed ? '›' : '‹' }}</span></button>

      <div class="sidebar-label">工作空间</div>
      <button class="project-switcher" :aria-label="currentProject?.name || '所有项目'" :title="sidebarCollapsed ? currentProject?.name || '所有项目' : undefined" @click="currentProject = null; view = 'overview'">
        <span class="project-avatar">{{ currentProject?.name?.slice(0, 1) || 'W' }}</span>
        <span class="project-switcher-text"><b>{{ currentProject?.name || '所有项目' }}</b><small>{{ currentProject ? currentProject.region || '本地项目' : `${projects.length} 个本地项目` }}</small></span>
        <span class="chevron">⌄</span>
      </button>

      <template v-if="currentProject">
        <div class="sidebar-label nav-caption">项目工作流</div>
        <nav class="main-nav" aria-label="项目工作流">
          <button v-for="item in navItems" :key="item.key" :class="{ active: view === item.key }" :aria-label="item.label" :title="sidebarCollapsed ? item.label : undefined" @click="view = item.key">
            <span class="nav-symbol">{{ item.symbol }}</span><span>{{ item.label }}</span>
            <span v-if="item.key === 'review' && pendingRecords" class="nav-count">{{ pendingRecords }}</span>
          </button>
        </nav>
        <div class="sidebar-project-card">
          <div class="card-eyebrow">当前调查</div>
          <b>{{ currentProject.year }} · {{ currentProject.region || '区域未填写' }}</b>
          <div class="mini-progress"><span :style="{ width: records.length ? `${reviewedRecords / records.length * 100}%` : '0%' }"></span></div>
          <small>{{ reviewedRecords }} / {{ records.length }} 张已审核</small>
        </div>
      </template>
      <div v-else class="sidebar-empty">
        <div class="empty-pulse"></div>
        <b>从一个调查开始</b>
        <p>创建本地项目，开始整理相机影像。</p>
        <button class="button button-light button-small" @click="showProjectForm = true">＋ 新建项目</button>
      </div>

      <div class="sidebar-bottom">
        <div class="privacy-lock"><span>◈</span><div><b>本地优先</b><small>原图留在本机原位置</small></div><i></i></div>
        <div class="sidebar-version">WILD SIFT <span>v0.1 · MVP</span></div>
      </div>
    </aside>

    <main class="main-area">
      <header class="topbar">
        <div class="breadcrumb"><span>工作空间</span><i>/</i><b>{{ currentProject ? (navItems.find(item => item.key === view)?.label || '项目概览') : '项目列表' }}</b></div>
        <div class="topbar-actions">
          <span class="local-status"><i></i> 本地数据已保存</span>
          <button class="icon-button" title="恢复项目备份" aria-label="恢复项目备份" @click="backupInput?.click()">↥</button>
          <input ref="backupInput" class="visually-hidden" type="file" accept=".json,application/json" @change="restoreBackup" />
          <button class="user-chip" title="本地单人工作区">LS</button>
        </div>
      </header>

      <div v-if="notice" class="toast toast-success" role="status"><span>✓</span>{{ notice }}<button @click="notice = ''">×</button></div>
      <div v-if="errorMessage" class="toast toast-error" role="alert"><span>!</span>{{ errorMessage }}<button @click="errorMessage = ''">×</button></div>

      <section v-if="loading" class="loading-state"><div class="spinner"></div><p>正在读取本地项目…</p></section>

      <template v-else-if="!currentProject">
        <section class="page-content dashboard-page">
          <div class="welcome-row">
            <div>
              <div class="eyebrow"><span class="eyebrow-dot"></span> 本地影像工作台</div>
              <h1>把每一次触发，<em>变成有价值的记录。</em></h1>
              <p class="page-intro">导入、审核、整理和导出你的红外相机调查数据。原始影像始终保留在本地。</p>
            </div>
            <div class="hero-actions">
              <button class="button button-primary" @click="showProjectForm = true"><span>＋</span> 新建项目</button>
              <button class="button button-outline" @click="loadDemoProject">浏览演示数据 <span>↗</span></button>
            </div>
          </div>

          <div class="privacy-banner">
            <div class="privacy-icon">◈</div>
            <div><b>原图默认留在本机。</b><span>桌面版保存本机路径，浏览器版只在当前浏览器保存项目元数据。运行检测时，影像会发送到审核区配置的推理服务。</span></div>
            <span class="privacy-badge">LOCAL FIRST</span>
          </div>

          <div class="section-heading">
            <div><div class="eyebrow muted-eyebrow">调查档案</div><h2>最近的项目 <span>{{ projects.length }}</span></h2></div>
            <button class="text-button" @click="backupInput?.click()">导入项目备份 <span>↗</span></button>
          </div>

          <div v-if="projects.length" class="project-grid">
            <article v-for="(project, index) in projects" :key="project.id" class="project-card" :class="{ 'project-card-featured': index === 0 }">
              <button class="card-open" :aria-label="`打开 ${project.name}`" @click="openProject(project)">
                <div class="project-card-top">
                  <div class="project-icon" :class="`palette-${index % 4}`">{{ project.name.slice(0, 1) }}</div>
                  <span class="project-year">{{ project.year }}</span>
                </div>
                <h3>{{ project.name }}</h3>
                <p>{{ project.region || '调查区域未填写' }}</p>
                <div class="project-stats">
                  <span><b>{{ projectStats[project.id]?.images ?? 0 }}</b> 影像</span>
                  <span><b>{{ project.sites.length }}</b> 个位点</span>
                </div>
                <div class="project-card-footer"><span>{{ project.lead || '负责人未填写' }}</span><span>{{ formatDate(project.createdAt) }}</span></div>
                <span class="card-arrow">↗</span>
              </button>
            </article>
            <button class="new-project-card" @click="showProjectForm = true"><span>＋</span><b>创建新调查项目</b><small>从空白项目开始整理影像</small></button>
          </div>
          <div v-else class="empty-project-state">
            <div class="empty-illustration"><div class="sun"></div><div class="hill hill-back"></div><div class="hill hill-front"></div><div class="camera-illustration">⌖</div></div>
            <h3>新的调查，从这里开始</h3>
            <p>创建项目并导入第一批影像，或先打开演示项目体验审核流程。</p>
            <div><button class="button button-primary" @click="showProjectForm = true">创建第一个项目</button><button class="button button-text" @click="loadDemoProject">看看演示数据</button></div>
          </div>

          <div class="feature-row">
            <div><span class="feature-number">01</span><div><b>导入与整理</b><small>读取 JPG/JPEG 文件，按文件名解析相机与时间</small></div></div>
            <div><span class="feature-number">02</span><div><b>审核与标注</b><small>快捷键、检测框、位点绑定与物种记录</small></div></div>
            <div><span class="feature-number">03</span><div><b>质控与导出</b><small>检查异常，并导出开放格式数据包</small></div></div>
          </div>
        </section>
      </template>

      <template v-else>
        <section v-if="view === 'overview'" class="page-content">
          <div class="project-heading">
            <div>
              <div class="eyebrow"><span class="eyebrow-dot"></span> {{ currentProject.year }} · {{ currentProject.region || '区域待补充' }}</div>
              <h1>{{ currentProject.name }}</h1>
              <p class="page-intro">{{ currentProject.notes || '从导入影像开始，推进本次调查的内业分拣和标注。' }}</p>
            </div>
            <div class="hero-actions">
              <button class="button button-outline" @click="backupInput?.click()">导入备份</button>
              <button class="button button-primary" @click="view = 'review'; imageInput?.click()">＋ 导入影像</button>
              <input ref="imageInput" class="visually-hidden" type="file" accept=".jpg,.jpeg,image/jpeg" multiple @change="onFilesSelected" />
              <input ref="directoryInput" class="visually-hidden" type="file" accept=".jpg,.jpeg,image/jpeg" webkitdirectory multiple @change="onFilesSelected" />
            </div>
          </div>
          <div class="project-meta-strip">
            <span><small>调查负责人</small><b>{{ currentProject.lead || '—' }}</b></span>
            <span><small>项目创建于</small><b>{{ formatDate(currentProject.createdAt) }}</b></span>
            <span><small>位点</small><b>{{ currentProject.sites.length }} 个</b></span>
            <button class="text-button danger-text" @click="deleteCurrentProject">删除项目</button>
          </div>
          <div class="stats-grid">
            <article class="stat-card stat-card-dark"><span class="stat-label">影像总数</span><b>{{ records.length.toLocaleString() }}</b><small>本地影像记录</small><span class="stat-decor">▧</span></article>
            <article class="stat-card"><span class="stat-label">已完成审核</span><b>{{ reviewedRecords.toLocaleString() }}</b><small>{{ records.length ? `${Math.round(reviewedRecords / records.length * 100)}% 完成率` : '导入影像后开始审核' }}</small><span class="stat-decor green-decor">✓</span></article>
            <article class="stat-card"><span class="stat-label">等待审核</span><b>{{ pendingRecords.toLocaleString() }}</b><small>待人工复核</small><span class="stat-decor amber-decor">◷</span></article>
            <article class="stat-card"><span class="stat-label">位点数量</span><b>{{ currentProject.sites.length.toLocaleString() }}</b><small>已配置调查点位</small><span class="stat-decor blue-decor">⌖</span></article>
          </div>

          <div class="overview-grid">
            <article class="panel workflow-panel">
              <div class="panel-heading"><div><div class="eyebrow muted-eyebrow">NEXT STEPS</div><h2>调查工作流</h2></div><span class="live-pill"><i></i> 本地项目</span></div>
              <div class="workflow-list">
                <button class="workflow-step" @click="imageInput?.click()"><span class="step-index" :class="{ 'step-done': records.length }">{{ records.length ? '✓' : '01' }}</span><span class="step-body"><b>导入相机影像</b><small>选择照片或整个文件夹，支持 JPG/JPEG</small></span><span class="step-arrow">↗</span></button>
                <button class="workflow-step" :disabled="!records.length" @click="view = 'review'"><span class="step-index" :class="{ 'step-done': reviewedRecords }">{{ reviewedRecords ? '✓' : '02' }}</span><span class="step-body"><b>审核与标注</b><small>{{ records.length ? `${pendingRecords} 张影像等待人工审核` : '完成导入后即可开始' }}</small></span><span class="step-arrow">↗</span></button>
                <button class="workflow-step" :disabled="!records.length" @click="view = 'quality'"><span class="step-index" :class="{ 'step-done': records.length && !qualityIssues.length }">{{ records.length && !qualityIssues.length ? '✓' : '03' }}</span><span class="step-body"><b>检查数据质量</b><small>{{ records.length ? `${qualityIssues.length} 项需要检查` : '检查时间、位点与重复记录' }}</small></span><span class="step-arrow">↗</span></button>
                <button class="workflow-step" :disabled="!records.length" @click="view = 'export'"><span class="step-index">04</span><span class="step-body"><b>导出调查数据</b><small>Camtrap DP、DwC-A、Excel 和备份包</small></span><span class="step-arrow">↗</span></button>
              </div>
              <div class="workflow-footer"><span>快捷键已就绪</span><div><kbd>←</kbd><kbd>→</kbd><span>浏览</span><kbd>Space</kbd><span>通过</span></div></div>
            </article>
            <article class="panel import-panel">
              <div class="panel-heading"><div><div class="eyebrow muted-eyebrow">QUICK IMPORT</div><h2>快速导入</h2></div><span class="import-icon">↧</span></div>
              <p>选择单张/多张图片，或导入相机卡文件夹。图片只在本次浏览器会话中读取。</p>
              <button class="drop-zone" @click="imageInput?.click()" @dragover.prevent @drop="onFilesDropped"><span class="upload-mark">↑</span><b>点击选择影像</b><small>或拖入 JPG/JPEG 文件</small><span class="format-tag">JPG · JPEG</span></button>
              <div class="import-options"><button @click="directoryInput?.click()">▤ 选择文件夹</button><button @click="siteFileInput?.click()">⌖ 导入位点 CSV</button></div>
              <input ref="siteFileInput" class="visually-hidden" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" @change="loadSiteList" />
              <div class="privacy-footnote">◈ 原始影像不会上传，也不会保存到浏览器数据库。</div>
            </article>
          </div>
          <div v-if="records.length" class="recent-strip">
            <div class="section-heading compact-heading"><div><div class="eyebrow muted-eyebrow">RECENT ACTIVITY</div><h2>最近导入的影像</h2></div><button class="text-button" @click="view = 'review'">打开审核台 <span>→</span></button></div>
            <button v-for="record in records.slice(-5).reverse()" :key="record.id" class="recent-record" @click="goToRecord(record.id)">
              <span class="file-thumb">{{ record.annotation?.isFalseTrigger ? '○' : '▧' }}</span><span><b>{{ record.fileName }}</b><small>{{ record.cameraId || '相机待识别' }} · {{ formatTime(record.captureTime) }}</small></span><span class="record-status" :class="record.annotation?.verified ? 'status-reviewed' : 'status-pending'">{{ record.annotation?.verified ? '已审核' : '待审核' }}</span><span>↗</span>
            </button>
          </div>
        </section>

        <section v-else-if="view === 'review'" class="review-view">
          <div class="review-topline">
            <div><div class="eyebrow"><span class="eyebrow-dot"></span> REVIEW WORKSPACE</div><h1>影像审核 <span class="heading-count">{{ filteredRecords.length }}</span></h1></div>
            <div class="review-tools">
              <button class="button button-outline button-small" @click="imageInput?.click()">＋ 添加影像</button>
              <button class="button button-outline button-small" @click="directoryInput?.click()">▤ 选择文件夹</button>
              <button class="button button-dark button-small" :disabled="!filteredRecords.length || busy" @click="runDetection(filteredRecords.filter(record => !record.annotation?.verified))">▷ 批量运行检测</button>
            </div>
          </div>
          <input ref="imageInput" class="visually-hidden" type="file" accept=".jpg,.jpeg,image/jpeg" multiple @change="onFilesSelected" />
          <input ref="directoryInput" class="visually-hidden" type="file" accept=".jpg,.jpeg,image/jpeg" webkitdirectory multiple @change="onFilesSelected" />
          <div class="filter-toolbar">
            <label class="search-input"><span>⌕</span><input v-model="query" placeholder="搜索文件名、相机编号、物种…" /></label>
            <select v-model="filterMode" aria-label="审核状态筛选"><option value="all">全部影像</option><option value="pending">待审核</option><option value="reviewed">已审核</option><option value="empty">假触发 / 空拍</option><option value="detections">有检测框</option><option value="metadata">元数据异常</option></select>
            <select v-model="cameraFilter" aria-label="相机筛选"><option value="">全部相机</option><option v-for="camera in cameras" :key="camera" :value="camera">{{ camera }}</option></select>
            <select v-model="siteFilter" aria-label="位点筛选"><option value="">全部位点</option><option v-for="site in currentProject.sites" :key="site.siteId" :value="site.siteId">{{ site.siteName }}</option></select>
            <select v-model="speciesFilter" aria-label="物种筛选"><option value="">全部物种</option><option v-for="species in speciesOptions" :key="species" :value="species">{{ species }}</option></select>
            <label class="date-filter"><span>从</span><input v-model="startDateFilter" aria-label="开始日期筛选" type="date" /></label>
            <label class="date-filter"><span>至</span><input v-model="endDateFilter" aria-label="结束日期筛选" type="date" /></label>
            <button v-if="siteFilter" class="text-button bind-button" @click="bindSiteToAll">将位点应用到筛选影像</button>
            <button v-if="filteredRecords.length" class="text-button bind-button" @click="batchMarkFalseTrigger">批量标记空拍</button>
            <button v-if="filteredRecords.some(record => record.annotation)" class="text-button bind-button" @click="batchEditNotes">批量修改备注</button>
            <button v-if="filteredRecords.some(record => record.annotation)" class="text-button danger-text bind-button" @click="batchClearAnnotations">清除筛选标注</button>
          </div>

          <div v-if="busy" class="detection-progress">
            <div><span>检测队列</span><b>{{ detectionProgress }} / {{ detectionTotal }}</b></div><div class="progress-track"><span :style="{ width: detectionTotal ? `${detectionProgress / detectionTotal * 100}%` : '0%' }"></span></div>
            <button @click="detectionPaused = !detectionPaused">{{ detectionPaused ? '继续' : '暂停' }}</button><button @click="detectionCancelled = true">取消</button>
          </div>
          <div v-if="failedDetectionIds.length && !busy" class="failed-banner"><span>{{ failedDetectionIds.length }} 张影像推理失败</span><button @click="runDetection(records.filter(record => failedDetectionIds.includes(record.id)))">重试失败项</button></div>

          <div v-if="currentRecord" class="review-layout">
            <section class="image-stage">
              <div class="stage-topbar"><div><span class="stage-live-dot"></span>{{ currentRecord.cameraId || '相机未识别' }}<span class="stage-divider">/</span>{{ currentRecord.siteId || '位点未绑定' }}</div><div><span>{{ currentIndex + 1 }} <i>/</i> {{ filteredRecords.length }}</span><button title="上一张" :disabled="currentIndex === 0" @click="goToPrevious">←</button><button title="下一张" :disabled="currentIndex >= filteredRecords.length - 1" @click="goToNext">→</button><button class="delete-image-button" title="删除当前影像记录；不会删除原始文件" :disabled="busy" @click="deleteCurrentImage">删除影像</button></div></div>
              <div ref="imageCanvasElement" class="image-canvas">
                <img v-if="currentFileUrl" :src="currentFileUrl" :alt="currentRecord.fileName" @load="updateImageAspectRatio" />
                <div v-else class="image-placeholder"><div class="placeholder-landscape"><span class="placeholder-moon"></span><span class="placeholder-hill"></span><span class="placeholder-hill second-hill"></span><span class="placeholder-tree">♠</span><span class="placeholder-animal">⌁</span></div><div class="placeholder-caption"><span>影像预览不可用</span><small>{{ imageUnavailableHint(currentRecord) }}</small><div class="placeholder-actions"><button :disabled="busy" @click.stop="imageInput?.click()">重新选择影像</button><button :disabled="busy" @click.stop="directoryInput?.click()">重新选择文件夹</button></div></div></div>
                <svg v-if="currentFileUrl && currentImageAspectRatio && currentRecord.detections.length" class="detection-overlay" :viewBox="`0 0 ${detectionOverlayWidth} ${detectionOverlayHeight}`" preserveAspectRatio="xMidYMid meet">
                  <g v-for="(detection, index) in visibleDetections" :key="index">
                    <rect :x="detection.bbox[0] * detectionOverlayWidth" :y="detection.bbox[1] * detectionOverlayHeight" :width="(detection.bbox[2] - detection.bbox[0]) * detectionOverlayWidth" :height="(detection.bbox[3] - detection.bbox[1]) * detectionOverlayHeight" fill="none" stroke="#a8e1ae" stroke-width="2" />
                    <text :x="detection.bbox[0] * detectionOverlayWidth" :y="Math.max(detection.bbox[1] * detectionOverlayHeight - 6, 12)" class="bbox-label">{{ detectionOverlayLabel(detection) }}</text>
                  </g>
                </svg>
                <span class="stage-counter">{{ currentRecord.detections.length }} 个检测框</span>
                <span v-if="currentRecord.annotation?.verified" class="reviewed-stamp">✓ 已审核</span>
              </div>
              <div class="image-caption"><div><b>{{ currentRecord.fileName }}</b><span>{{ currentRecord.filePath }}</span></div><div class="image-time">{{ formatTime(currentRecord.captureTime) }}</div></div>
              <div class="sequence-strip"><span>相邻影像</span><button v-for="(record, index) in filteredRecords.slice(Math.max(currentIndex - 2, 0), currentIndex + 3)" :key="record.id" :class="{ 'sequence-active': record.id === currentRecord.id }" @click="currentIndex = filteredRecords.findIndex(item => item.id === record.id)"><span>{{ String(index + 1).padStart(2, '0') }}</span><b>{{ record.fileName.slice(-13) }}</b></button></div>
            </section>

            <aside class="annotation-panel">
              <div class="annotation-panel-header"><div><div class="eyebrow muted-eyebrow">ANNOTATION</div><h2>审核与标注</h2></div><span :class="['record-status', currentRecord.annotation?.verified ? 'status-reviewed' : 'status-pending']">{{ currentRecord.annotation?.verified ? '已审核' : '待审核' }}</span></div>
              <div class="panel-scroll">
                <div class="form-section"><label class="field-label">判定结果 <span>必填</span></label>
                  <div class="category-grid">
                    <button :class="{ selected: form.category === 'animal' }" @click="form.category = 'animal'"><span>♧</span>动物 <kbd>A</kbd></button>
                    <button :class="{ selected: form.category === 'person' }" @click="form.category = 'person'"><span>♙</span>人员 <kbd>P</kbd></button>
                    <button :class="{ selected: form.category === 'vehicle' }" @click="form.category = 'vehicle'"><span>▰</span>车辆 <kbd>V</kbd></button>
                    <button :class="{ selected: form.category === 'false-trigger' }" @click="form.category = 'false-trigger'"><span>◌</span>假触发 <kbd>D</kbd></button>
                  </div>
                </div>
                <div v-if="form.category === 'animal'" class="form-section species-section">
                  <label class="field-label" for="taxon-name">中文俗名 <span>可选</span></label>
                  <input id="taxon-name" v-model="form.taxonName" list="species-list" placeholder="输入中文名" />
                  <datalist id="species-list"><option value="豹猫"></option><option value="赤麂"></option><option value="野猪"></option><option value="中华鬣羚"></option><option value="小熊猫"></option><option value="藏酋猴"></option></datalist>
                  <label class="field-label" for="english-name">英文俗名 <span>可选</span></label>
                  <input id="english-name" v-model="form.englishName" placeholder="如 Virginia opossum" />
                  <label class="field-label" for="scientific-name">学名 <span>可选</span></label>
                  <input id="scientific-name" v-model="form.scientificName" class="field-secondary" placeholder="如 Didelphis virginiana" />
                  <div class="field-pair"><label><span>数量</span><input v-model.number="form.count" type="number" min="1" /></label><label><span>个体标记</span><input v-model="form.individualId" placeholder="如 豹猫 #01" /></label></div>
                </div>
                <div class="form-section"><label class="field-label">相机与时间 <span>可手动修正</span></label><div class="metadata-edit"><input v-model="form.cameraId" aria-label="相机编号" placeholder="相机编号" /><input v-model="form.captureTime" aria-label="拍摄时间" type="datetime-local" /></div></div>
                <div class="form-section"><label class="field-label" for="site-select">调查位点 <span>可选</span></label><select id="site-select" v-model="form.siteId"><option value="">选择一个位点</option><option v-for="site in currentProject.sites" :key="site.siteId" :value="site.siteId">{{ site.siteName }} · {{ site.siteId }}</option></select><small v-if="!currentProject.sites.length" class="field-hint">可在项目概览导入位点 CSV 清单。</small></div>
                <div class="form-section"><label class="field-label" for="notes">行为 / 调查备注 <span>可选</span></label><textarea id="notes" v-model="form.notes" rows="3" placeholder="记录行为、环境或其他观察…"></textarea></div>
                <div class="form-section"><label class="field-label" for="annotator">标注人 <span>可选</span></label><input id="annotator" v-model="form.annotatedBy" placeholder="姓名或团队" /></div>
                <div class="detection-box">
                  <div class="detection-head"><span class="detection-icon">✳</span><div><b>{{ form.category === 'animal' ? 'SpeciesNet 检测与物种分类' : '目标检测' }}</b><small>{{ currentRecord.detections.length ? `${currentRecord.detections.length} 个候选框` : currentRecord.status === 'detected' ? '未发现目标' : '尚未运行检测' }}</small></div><button title="对当前影像运行检测" :disabled="busy || !hasImageSource(currentRecord)" @click="runDetection()">↻</button></div>
                  <div v-if="form.category === 'animal' && speciesPredictions.length" class="species-predictions">
                    <div v-for="(detection, index) in speciesPredictions" :key="index" class="species-prediction-row">
                      <div><b>{{ bilingualSpeciesName(detection.speciesPrediction) }}</b><small>{{ detection.speciesPrediction?.taxonRank || '分类候选' }} · {{ confidencePercent(detection.speciesPrediction?.confidence || 0) }}</small></div>
                      <button @click="applySpeciesSuggestion(detection)">填入标注</button>
                    </div>
                    <small class="field-hint">模型结果仅作建议；请核验后再保存为人工标注。</small>
                  </div>
                  <label v-if="form.category === 'animal'" class="threshold-control"><span>SpeciesNet 综合置信度阈值</span><b>{{ confidencePercent(speciesConfidenceThreshold) }}</b><input v-model.number="speciesConfidenceThreshold" aria-label="SpeciesNet 置信度阈值" type="range" min="0" max="1" step="0.05" /></label>
                  <div class="detector-config"><input v-model="detectorUrl" aria-label="推理服务地址" /><button @click="checkDetector">测试连接</button></div>
                </div>
              </div>
              <div class="annotation-actions"><button class="button button-primary action-save" @click="saveAnnotation(true)">保存并下一张 <kbd>Space</kbd></button><button class="button button-outline action-save-later" @click="saveAnnotation()">保存 <kbd>S</kbd></button></div>
            </aside>
          </div>
          <div v-else class="review-empty"><div class="empty-illustration small-illustration"><div class="sun"></div><div class="hill hill-back"></div><div class="hill hill-front"></div><div class="camera-illustration">⌖</div></div><h2>{{ records.length ? '没有符合条件的影像' : '还没有导入影像' }}</h2><p>{{ records.length ? '调整筛选条件，或导入更多影像。' : '选择 JPG/JPEG 影像或整个文件夹，开始整理调查资料。' }}</p><div><button class="button button-primary" @click="imageInput?.click()">选择影像</button><button class="button button-outline" @click="directoryInput?.click()">选择文件夹</button></div></div>
        </section>

        <section v-else-if="view === 'map'" class="page-content map-page">
          <div class="page-title-row">
            <div><div class="eyebrow"><span class="eyebrow-dot"></span> SITE OVERVIEW</div><h1>位点地图</h1><p class="page-intro">查看项目位点分布，或加载本地 PMTiles 离线底图；地图文件不会上传。</p></div>
            <div class="map-actions">
              <button class="button button-outline" :disabled="defaultPMTilesLoading" @click="mapFileInput?.click()">{{ defaultPMTilesLoading ? '加载默认地图…' : localPMTilesMap ? '更换本地地图' : '加载本地 PMTiles' }}</button>
              <button v-if="localPMTilesMap" class="button button-text" @click="clearLocalMap">卸载底图</button>
              <button class="button button-outline" @click="downloadSiteCsvSample">下载位点 CSV 样例</button>
              <button class="button button-outline" @click="siteFileInput?.click()">＋ 导入位点 CSV</button>
              <input ref="mapFileInput" class="visually-hidden" type="file" accept=".pmtiles,application/octet-stream" @change="loadLocalMap" />
              <input ref="siteFileInput" class="visually-hidden" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" @change="loadSiteList" />
            </div>
          </div>
          <div class="map-layout">
            <div class="map-panel"><div ref="mapElement" class="map-canvas"></div><div v-if="!currentProject.sites.length" class="map-empty-overlay"><span>⌖</span><b>还没有调查位点</b><small>导入 CSV 清单，在地图上查看样点分布。</small><button class="button button-primary button-small" @click="siteFileInput?.click()">导入位点 CSV</button></div><div class="map-legend"><span><i class="legend-dot green"></i>有已审核记录</span><span><i class="legend-dot amber"></i>暂无已审核记录</span><span class="map-local-tag">◈ {{ localPMTilesMap ? '本地离线底图' : '本地坐标图' }}</span></div></div>
            <aside class="site-list-panel"><div class="site-list-heading"><div><div class="eyebrow muted-eyebrow">PROJECT SITES</div><h2>调查位点 <span>{{ currentProject.sites.length }}</span></h2></div><button class="icon-button" title="导入位点清单" @click="siteFileInput?.click()">＋</button></div>
              <div v-if="currentProject.sites.length" class="site-list">
                <div v-for="site in currentProject.sites" :key="site.siteId" class="site-item" :class="{ 'site-item-active': selectedSite === site.siteId }">
                  <button class="site-item-main" @click="focusSite(site)"><span class="site-dot" :class="{ 'site-dot-reviewed': mapSites.find(item => item.siteId === site.siteId)?.hasReviewed }"></span><span class="site-info"><b>{{ site.siteName }}</b><small>{{ site.siteId }} · {{ site.habitat || '生境未填写' }}</small><small class="coordinate-line">{{ site.lat.toFixed(4) }}, {{ site.lon.toFixed(4) }}</small></span><span class="site-count">{{ records.filter(record => record.siteId === site.siteId).length }}</span></button>
                  <button class="site-edit-button" :aria-label="`修正 ${site.siteName} 坐标`" title="修正坐标" @click="editSite(site)">✎</button>
                </div>
              </div>
              <div v-else class="site-list-empty"><span>⌖</span><p>导入位点 CSV<br />开始查看空间分布</p></div>
              <div class="map-note">
                <template v-if="localPMTilesMap">
                  <b>{{ localPMTilesMap.isDefault ? `内置中国及港澳台离线地图（PMTiles，zoom ${localPMTilesMap.header.minZoom}–${localPMTilesMap.header.maxZoom}）` : localPMTilesMap.fileName }}</b>
                  <span>{{ localPMTilesMap.attribution }}</span>
                  <span v-if="localPMTilesMap.isDefault">底图按中国大陆、香港、澳门及台湾区域裁切，瓦片覆盖 zoom {{ localPMTilesMap.header.minZoom }}–{{ localPMTilesMap.header.maxZoom }}；地图视图可放大至 zoom {{ DEFAULT_MAP_MAX_ZOOM }}，超过瓦片上限只放大已有瓦片，不会增加地图细节。</span>
                  <span v-else>仅在本机会话读取，不上传；刷新或重启后需重新选择。</span>
                  <span v-if="localPMTilesMap.isProtomapsBasemap">地名标签使用随应用提供的离线字形，不请求在线字体。</span>
                  <span v-else-if="localPMTilesMap.vectorLayerIds.length">此 MVT 文件已显示通用矢量图层；非 Protomaps 图层暂不自动绘制文字标签。</span>
                </template>
                <span v-else-if="defaultPMTilesLoading">正在加载内置中国离线底图…</span>
                <template v-else>位点坐标不会发送给在线地图服务。可加载本地 PMTiles 底图；未加载时显示本地坐标画布。</template>
              </div>
            </aside>
          </div>
          <div class="timeline-panel"><div><span class="timeline-icon">◷</span><span><b>调查时间轴</b><small>按拍摄日期查看记录</small></span></div><input type="range" min="0" :max="Math.max(records.length - 1, 0)" :value="Math.max(currentIndex, 0)" :disabled="!records.length" @input="event => { currentIndex = Number((event.target as HTMLInputElement).value) }" @change="view = 'review'" /><span class="timeline-date">{{ records[currentIndex]?.captureTime?.slice(0, 10) || '暂无影像记录' }}</span></div>
        </section>

        <section v-else-if="view === 'quality'" class="page-content quality-page">
          <div class="page-title-row"><div><div class="eyebrow"><span class="eyebrow-dot"></span> DATA QUALITY</div><h1>数据质控</h1><p class="page-intro">在导出前检查元数据完整性、坐标、时间和重复影像。</p></div><button class="button button-outline" @click="notify('质控已重新运行。')">↻ 重新检查</button></div>
          <div class="quality-summary"><div class="quality-symbol" :class="{ 'quality-ok': qualityIssues.length === 0 && records.length }">{{ qualityIssues.length ? '!' : '✓' }}</div><div><b>{{ qualityIssues.length ? `${qualityIssues.length} 项需要检查` : records.length ? '当前数据检查通过' : '等待导入数据' }}</b><small>{{ records.length ? `检查了 ${records.length} 条影像记录与 ${currentProject.sites.length} 个位点` : '导入影像或位点清单后会显示检查结果' }}</small></div><span class="quality-count">{{ qualityIssues.length.toString().padStart(2, '0') }} <small>ISSUES</small></span></div>
          <div class="quality-metrics"><article><span>元数据异常</span><b>{{ unresolvedRecords.length }}</b><small>缺少时间或相机编号</small></article><article><span>缺少位点</span><b>{{ records.filter(record => record.annotation?.verified && !record.annotation.isFalseTrigger && !record.siteId).length }}</b><small>已审核的动物记录</small></article><article><span>布设信息缺失</span><b>{{ currentProject.sites.filter(site => !site.deploymentStart || !site.deploymentEnd).length }}</b><small>位点起止时间</small></article><article><span>未来时间</span><b>{{ qualityIssues.filter(issue => issue.type === 'time').length }}</b><small>拍摄时间超过当前日期</small></article></div>
          <div class="panel issue-panel"><div class="panel-heading"><div><div class="eyebrow muted-eyebrow">REVIEW ITEMS</div><h2>需要关注 <span>{{ qualityIssues.length }}</span></h2></div><span v-if="qualityIssues.length" class="issue-label">建议导出前检查</span></div>
            <div v-if="qualityIssues.length" class="issue-list"><button v-for="(issue, index) in qualityIssues" :key="`${issue.title}-${index}`" class="issue-row" @click="goToRecord(issue.recordId)"><span class="issue-warning">{{ issue.type === 'duplicate' ? '⧉' : '!' }}</span><span><b>{{ issue.title }}</b><small>{{ issue.detail }}</small></span><span class="issue-type">{{ issue.type === 'metadata' ? '元数据' : issue.type === 'site' ? '位点' : issue.type === 'time' || issue.type === 'timezone' ? '时间' : issue.type === 'deployment' ? '布设' : issue.type === 'taxon' ? '分类' : issue.type === 'empty-run' ? '空拍提示' : '重复' }}</span><span>→</span></button></div>
            <div v-else class="all-clear"><span>✓</span><b>{{ records.length ? '没有发现需要处理的问题' : '等待影像导入' }}</b><small>{{ records.length ? '你可以继续审核或导出数据。' : '导入影像后会自动检查元数据。' }}</small></div>
          </div>
          <div class="quality-footnote">自动检查仅作提示：连续空拍不阻止导出；请在导出前自行核对物种和坐标基准。</div>
        </section>

        <section v-else class="page-content export-page">
          <div class="page-title-row"><div><div class="eyebrow"><span class="eyebrow-dot"></span> EXPORT DATA</div><h1>导出调查数据</h1><p class="page-intro">将已人工复核的数据打包为可交换格式。原始照片不会包含在导出文件中。</p></div><span class="export-ready"><i></i> 本地生成 · 不经服务器</span></div>
          <div class="export-summary"><div class="summary-icon">⇧</div><div><b>{{ reviewedRecords }} 条已审核记录可导出</b><small>未复核记录默认不进入标准数据包；项目备份会包含全部标注和检测结果。</small></div><button class="text-button" @click="view = 'quality'">查看质控报告 →</button></div>
          <div class="export-grid">
            <article class="export-card export-featured"><div class="export-card-top"><span class="export-file-icon camtrap-icon">DP</span><span class="standard-tag">RECOMMENDED</span></div><div class="eyebrow muted-eyebrow">CAMERA TRAP DATA PACKAGE</div><h2>Camtrap DP</h2><p>面向红外相机调查的开放数据包，包含位点、影像索引与人工复核观测。适合项目归档和生态平台交换。</p><div class="export-includes"><span>deployments.csv</span><span>media.csv</span><span>observations.csv</span></div><button class="button button-dark" :disabled="!reviewedRecords" @click="exportSafely('camtrap')">导出 Camtrap DP <span>↗</span></button><small class="export-card-note">只包含元数据与标注，不包含原始照片。</small></article>
            <article class="export-card"><div class="export-card-top"><span class="export-file-icon dwc-icon">DwC</span><span class="version-tag">DARWIN CORE</span></div><div class="eyebrow muted-eyebrow">DARWIN CORE ARCHIVE</div><h2>DwC-A</h2><p>输出 occurrence 主表与 multimedia 扩展，可用于 GBIF IPT 等生物多样性数据工作流。</p><div class="export-includes"><span>occurrence.txt</span><span>multimedia.txt</span><span>meta.xml</span></div><button class="button button-outline" :disabled="!reviewedRecords" @click="exportSafely('dwca')">导出 DwC-A <span>↗</span></button><small class="export-card-note">提交 GBIF 前请检查许可证与分类信息。</small></article>
            <article class="export-card"><div class="export-card-top"><span class="export-file-icon xlsx-icon">XLS</span><span class="version-tag">SPREADSHEET</span></div><div class="eyebrow muted-eyebrow">DOMESTIC FIELD LOG</div><h2>调查台账 Excel</h2><p>便于日常汇总和报告整理的调查记录表，包含相机、位点、时间和物种标注信息。</p><div class="export-includes"><span>.xlsx</span><span>中文字段</span><span>已审核记录</span></div><button class="button button-outline" :disabled="!reviewedRecords" @click="exportSafely('excel')">导出台账 <span>↗</span></button><small class="export-card-note">使用 Excel 或兼容表格软件打开。</small></article>
          </div>
          <div class="backup-card"><span class="backup-icon">◫</span><div><b>项目备份包</b><small>将项目配置、位点、全部标注和检测框导出为 JSON。导入另一台设备后，需重新选择原始影像。</small></div><button class="button button-outline button-small" @click="exportSafely('backup')">下载 JSON 备份 <span>↗</span></button></div>
          <div class="export-disclaimer"><span>◈</span><div><b>隐私与数据说明</b><p>所有数据包由浏览器本地生成。为保护影像隐私，原始图片不会被添加到数据包，也不会上传到 Wild Sift 或其他服务器。CSV/Archive 字段映射为 MVP 实现，正式提交外部平台前请使用对应官方校验器复核。</p></div></div>
        </section>
      </template>

      <footer v-if="currentProject" class="page-footer"><span>WILD SIFT <i>·</i> 本地优先影像工作台</span><span>原图不上传 <i>·</i> 数据保存在此浏览器</span></footer>
    </main>

    <div v-if="showProjectForm" class="modal-backdrop" @click.self="showProjectForm = false">
      <form class="project-modal" @submit.prevent="createProject">
        <div class="modal-heading"><div><div class="eyebrow"><span class="eyebrow-dot"></span> NEW SURVEY</div><h2>新建调查项目</h2><p>项目信息仅保存在本机。</p></div><button type="button" class="modal-close" aria-label="关闭" @click="showProjectForm = false">×</button></div>
        <label class="modal-field"><span>项目名称 <i>*</i></span><input v-model="projectForm.name" autofocus required placeholder="例如：2025 年秋季兽类监测" /></label>
        <div class="modal-field-row"><label class="modal-field"><span>调查负责人</span><input v-model="projectForm.lead" placeholder="姓名或团队" /></label><label class="modal-field year-field"><span>调查年份</span><input v-model.number="projectForm.year" type="number" min="1900" max="2200" /></label></div>
        <label class="modal-field"><span>调查区域</span><input v-model="projectForm.region" placeholder="保护区 / 样区名称" /></label>
        <label class="modal-field"><span>备注</span><textarea v-model="projectForm.notes" rows="2" placeholder="本次调查的补充说明…" /></label>
        <div class="modal-field-row"><label class="modal-field"><span>相机时区 <i>导出必需</i></span><select v-model="projectForm.timezoneOffset"><option value="">未知（不猜测）</option><option value="Z">UTC</option><option value="+08:00">UTC+08:00</option><option value="+07:00">UTC+07:00</option><option value="+09:00">UTC+09:00</option><option value="+01:00">UTC+01:00</option><option value="-05:00">UTC-05:00</option><option value="-06:00">UTC-06:00</option></select></label><label class="modal-field"><span>调查设计</span><select v-model="projectForm.samplingDesign"><option value="opportunistic">机会布设</option><option value="targeted">目标物种</option><option value="simpleRandom">简单随机</option><option value="systematicRandom">系统随机</option><option value="clusteredRandom">集群随机</option><option value="experimental">实验设计</option></select></label></div>
        <div class="site-import-row"><div><b>预定义位点</b><small>{{ projectForm.sites.length ? `已载入 ${projectForm.sites.length} 个位点` : 'CSV 可含布设开始 / 结束时间（ISO 8601）' }}</small></div><button type="button" class="button button-outline button-small" @click="modalSiteFileInput?.click()">导入 CSV</button><input ref="modalSiteFileInput" class="visually-hidden" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" @change="loadSiteList" /></div>
        <div class="modal-actions"><button type="button" class="button button-outline" @click="showProjectForm = false">取消</button><button type="submit" class="button button-primary">创建项目 <span>→</span></button></div>
      </form>
    </div>
  </div>
</template>
