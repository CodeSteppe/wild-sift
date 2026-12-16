<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { saveImages, saveProject, updateImageRecord } from './db'
import { DATA_LICENSE_OPTIONS } from './dataLicense'
import { messageOf } from './errorMessage'
import { isValidTimezoneOffset } from './parsing'
import { findQualityIssues, type QualityIssue } from './quality'
import { bilingualSpeciesName, chineseSpeciesName } from './speciesNames'
import { isImageReviewed } from './observationState'
import { DEFAULT_MAP_MAX_ZOOM, useOfflineMap } from './composables/useOfflineMap'
import { useProjectActions } from './composables/useProjectActions'
import { useReviewWorkspace } from './composables/useReviewWorkspace'
import SpeciesPicker from './components/SpeciesPicker.vue'
import ManualObservations from './components/ManualObservations.vue'
import type { ProjectFormState, ProjectStats, WorkspaceView } from './appTypes'
import type { ImageRecord, ManualObservation, Project, Site } from './types'

const projects = ref<Project[]>([])
const currentProject = ref<Project | null>(null)
const records = ref<ImageRecord[]>([])
const projectStats = ref<ProjectStats>({})
const sidebarCollapsed = ref(false)
const view = ref<WorkspaceView>('overview')
const loading = ref(true)
const isDesktop = ref(Boolean(window.wildSiftDesktop))
const notice = ref('')
const errorMessage = ref('')
const showProjectForm = ref(false)
const showProjectTimezoneModal = ref(false)
const projectTimezoneDraft = ref('')
const projectDataLicenseDraft = ref<Project['dataLicense'] | ''>('')
const projectMediaLicenseDraft = ref<Project['mediaLicense'] | ''>('')
const siteFileInput = ref<HTMLInputElement | null>(null)
const modalSiteFileInput = ref<HTMLInputElement | null>(null)
const backupInput = ref<HTMLInputElement | null>(null)
const mapFileInput = ref<HTMLInputElement | null>(null)
const selectedSite = ref('')
const projectForm = reactive<ProjectFormState>({
  name: '',
  lead: '',
  year: new Date().getFullYear(),
  region: '',
  notes: '',
  sites: [],
  timezoneOffset: '',
  samplingDesign: 'opportunistic',
  dataLicense: '',
  mediaLicense: '',
})
let noticeTimer = 0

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

function updateProjectFromTaxonomy(project: Project): void {
  if (currentProject.value?.id === project.id) currentProject.value = project
  projects.value = projects.value.map((item) => item.id === project.id ? project : item)
}

async function saveManualObservation(recordId: string, observation: ManualObservation | null, id: string, editing: boolean): Promise<boolean> {
  try {
    const updated = await updateImageRecord(recordId, (record) => {
      if (!isImageReviewed(record) || record.annotation?.isFalseTrigger) {
        throw new Error('请先保存非假触发的完整影像审核结果。')
      }
      const existing = record.manualObservations ?? []
      if (editing && !existing.some((item) => item.id === id)) throw new Error('补充记录不存在。')
      if (!editing && existing.some((item) => item.id === id)) throw new Error('补充记录编号重复。')
      return {
        ...record,
        manualObservations: observation
          ? [...existing.filter((item) => item.id !== id), observation]
          : existing.filter((item) => item.id !== id),
      }
    })
    if (!updated) throw new Error('影像记录不存在。')
    const current = records.value.find((record) => record.id === recordId)
    if (current) current.manualObservations = updated.manualObservations
    notify(observation ? '补充物种已保存。' : '补充物种已删除。')
    return true
  } catch (error) {
    showError(`保存补充物种失败：${messageOf(error)}`)
    return false
  }
}

const review = useReviewWorkspace({
  currentProject,
  records,
  projectStats,
  view,
  showProjectForm,
  persistImages,
  notify,
  showError,
})
const {
  applySpeciesSuggestion,
  batchClearAnnotations,
  batchEditNotes,
  batchMarkFalseTrigger,
  bindSiteToAll,
  busy,
  cameras,
  checkDetector,
  confidencePercent,
  currentFileUrl,
  currentImageAspectRatio,
  currentIndex,
  currentRecord,
  deleteSelectedImages,
  detectionCancelled,
  detectionOverlayHeight,
  detectionOverlayLabel,
  detectionOverlayWidth,
  detectionReviewCategory,
  detectionReviewLabel,
  detectionReviewStatus,
  detectionPaused,
  detectionProgress,
  detectionTotal,
  detectorUrl,
  detectorStatus,
  deleteCurrentImage,
  directoryInput,
  failedDetectionIds,
  filterMode,
  filteredRecords,
  form,
  goToNext,
  goToPrevious,
  goToRecord,
  markImageFalseTrigger,
  forgetImageSources,
  hasImageSource,
  imageCanvasElement,
  imageInput,
  imageUnavailableHint,
  reattachCurrentImage,
  reattachInput,
  onFilesDropped,
  onFilesSelected,
  openReviewImage,
  pendingRecords,
  query,
  reviewLayout,
  reviewListPage,
  reviewListPageCount,
  reviewListPageRecords,
  reviewListPageSelected,
  reviewListPageSize,
  reviewThumbnailUrls,
  reviewedRecords,
  runDetection,
  saveAnnotation,
  siteFilter,
  selectedDetectionIndex,
  selectDetection,
  selectedReviewImageIds,
  selectedReviewRecords,
  speciesConfidenceThreshold,
  speciesOptions,
  speciesPredictions,
  speciesCandidatePredictions,
  startDateFilter,
  endDateFilter,
  cameraFilter,
  speciesFilter,
  updateImageAspectRatio,
  visibleDetections,
  setReviewListPage,
  setReviewListPageSize,
  toggleReviewImageSelection,
  toggleReviewListPageSelection,
} = review

const detectorLoading = computed(() => isDesktop.value && detectorStatus.value.state === 'loading')
const extraAnnotationSummary = computed(() => {
  const fields = [
    form.category === 'animal' && form.englishName ? '英文名' : '',
    form.category === 'animal' && form.individualId ? '个体标记' : '',
    form.notes ? '备注' : '',
    form.annotatedBy.trim() && form.annotatedBy.trim() !== '未填写' ? '标注人' : '',
  ].filter(Boolean)
  return fields.length ? `已填：${fields.join(' · ')}` : '英文名、个体标记、备注和标注人'
})

function openProjectExportSettings(): void {
  if (!currentProject.value) return
  projectTimezoneDraft.value = currentProject.value.timezoneOffset ?? ''
  projectDataLicenseDraft.value = currentProject.value.dataLicense ?? ''
  projectMediaLicenseDraft.value = currentProject.value.mediaLicense ?? ''
  showProjectTimezoneModal.value = true
}

async function saveProjectExportSettings(): Promise<void> {
  const project = currentProject.value
  if (!project) return
  const input = projectTimezoneDraft.value.trim()
  const timezoneOffset = input.toUpperCase() === 'Z' ? 'Z' : input
  if (timezoneOffset && !isValidTimezoneOffset(timezoneOffset)) {
    showError('时区格式无效，请填写 Z 或 ±HH:MM（例如 +08:00）。')
    return
  }
  const updatedProject = {
    ...project,
    timezoneOffset: timezoneOffset || undefined,
    dataLicense: projectDataLicenseDraft.value || undefined,
    mediaLicense: projectMediaLicenseDraft.value || undefined,
  }
  if (!await persistProject(updatedProject)) return
  currentProject.value = updatedProject
  projects.value = projects.value.map((item) => item.id === updatedProject.id ? updatedProject : item)
  showProjectTimezoneModal.value = false
  notify('项目导出设置已更新。')
}

function handleReviewListPageInput(event: Event): void {
  const input = event.currentTarget
  if (!(input instanceof HTMLInputElement)) return
  const pageNumber = Number(input.value)
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) {
    input.value = String(reviewListPage.value + 1)
    return
  }
  setReviewListPage(pageNumber - 1)
  input.value = String(reviewListPage.value + 1)
}

function handleReviewListPageSizeInput(event: Event): void {
  const input = event.currentTarget
  if (!(input instanceof HTMLInputElement)) return
  const pageSize = Number(input.value)
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
    input.value = String(reviewListPageSize.value)
    return
  }
  setReviewListPageSize(pageSize)
  input.value = String(reviewListPageSize.value)
}

function openReviewFromStat(filter: 'all' | 'reviewed' | 'pending'): void {
  review.resetReviewState()
  filterMode.value = filter
  view.value = 'review'
}

const projectActions = useProjectActions({
  projects,
  currentProject,
  records,
  projectStats,
  busy,
  loading,
  view,
  showProjectForm,
  projectForm,
  persistProject,
  resetReviewState: review.resetReviewState,
  forgetImageSources,
  notify,
  showError,
})
const {
  createProject,
  deleteSelectedProjects,
  deleteCurrentProject,
  downloadSiteCsvSample,
  exportSafely,
  loadDemoProject,
  loadSiteList,
  openProject,
  restoreBackup,
  selectedProjectIds,
  toggleAllProjectSelection,
  toggleProjectSelection,
} = projectActions

const mapSites = computed(() => (currentProject.value?.sites ?? []).map((site) => ({
  ...site,
  hasReviewed: records.value.some((record) => record.siteId === site.siteId && isImageReviewed(record)),
})))
const mapWorkspace = useOfflineMap({
  view,
  currentProject,
  sites: mapSites,
  selectedSite,
  siteFilter,
  notify,
  showError,
})
const {
  defaultPMTilesLoading,
  focusSite,
  localPMTilesMap,
  mapElement,
  loadLocalMap,
  moveToSite,
  resetMapView,
  isMapFullscreen,
  toggleMapFullscreen,
  zoomMapIn,
  zoomMapOut,
} = mapWorkspace
const filteredPendingRecords = computed(() => filteredRecords.value.filter((record) => !isImageReviewed(record)))
const unresolvedRecords = computed(() => records.value.filter((record) => !record.captureTime || !record.cameraId))
const qualityCheckedAt = ref(new Date())
const qualityIssues = computed(() => findQualityIssues(records.value, currentProject.value, qualityCheckedAt.value))
const projectDataLicenseLabel = computed(() =>
  DATA_LICENSE_OPTIONS.find((option) => option.value === currentProject.value?.dataLicense)?.label ?? '未设置',
)
const projectMediaLicenseLabel = computed(() =>
  DATA_LICENSE_OPTIONS.find((option) => option.value === currentProject.value?.mediaLicense)?.label ?? '未设置',
)
const exportLicenseWarning = computed(() => {
  const project = currentProject.value
  if (!project) return null
  const dataLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.dataLicense)
  if (!dataLicense?.uri) {
    return {
      title: dataLicense?.value === 'not-public' ? '项目数据标记为不公开' : '未设置公开的数据许可证',
      detail: 'DwC-A 的 Occurrence license 字段将保持为空，Camtrap DP 也会省略许可信息；如需向 GBIF IPT 公开提交，请选择数据许可证。',
    }
  }
  const mediaLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.mediaLicense)
  if (!mediaLicense?.uri) {
    return {
      title: mediaLicense?.value === 'not-public' ? '原图标记为不公开' : '未设置公开的影像许可证',
      detail: 'DwC-A Multimedia 将不声明影像许可；Camtrap DP 只有在数据和影像均设置公开许可证时才写入许可证信息。',
    }
  }
  return null
})
const camtrapExportWarnings = computed(() => {
  const reviewedIds = new Set(records.value.filter(isImageReviewed).map((record) => record.id))
  const requiredFieldIssueTypes = new Set(['site', 'deployment', 'timezone', 'metadata'])
  return qualityIssues.value.filter((issue) =>
    requiredFieldIssueTypes.has(issue.type)
    && (!issue.recordId || reviewedIds.has(issue.recordId)),
  )
})

function openQualityIssue(issue: QualityIssue): void {
  if (issue.recordId) {
    goToRecord(issue.recordId)
    return
  }
  if (issue.type === 'timezone') {
    openProjectExportSettings()
    return
  }
  if (issue.type === 'license') {
    openProjectExportSettings()
    return
  }
  const site = currentProject.value?.sites.find((item) => item.siteId === issue.siteId)
  if (!site) return
  view.value = 'map'
  const coordinatesValid = Number.isFinite(site.lon)
    && Number.isFinite(site.lat)
    && Math.abs(site.lon) <= 180
    && Math.abs(site.lat) <= 90
  if (coordinatesValid) focusSite(site)
  else selectedSite.value = site.siteId
}

function recheckQuality(): void {
  qualityCheckedAt.value = new Date()
  notify('质控已重新运行。')
}

onMounted(async () => {
  await review.checkDesktopDetectorUrl()
  await projectActions.initialize()
})

onBeforeUnmount(() => {
  window.clearTimeout(noticeTimer)
})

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
  moveToSite({ ...site, lon, lat })
  notify(`已更新位点 ${site.siteName} 的坐标。`)
}

function reviewListSummary(record: ImageRecord): string {
  if (record.annotation?.isFalseTrigger) return '整张影像假触发'
  if (record.annotation?.verified) {
    if (record.annotation.category === 'animal') {
      return record.annotation.taxonName
        || record.annotation.englishName
        || record.annotation.scientificName
        || '动物'
    }
    return record.annotation.category === 'person' ? '人员' : '车辆'
  }
  const labels = record.detections.map((detection) => {
    const annotation = detection.annotation
    if (annotation?.category === 'false-trigger') return '误检'
    if (annotation) {
      return annotation.taxonName
        || annotation.englishName
        || annotation.scientificName
        || (annotation.category === 'person' ? '人员' : annotation.category === 'vehicle' ? '车辆' : '动物')
    }
    return detection.speciesPrediction
      ? chineseSpeciesName(detection.speciesPrediction) || detection.speciesPrediction.label
      : undefined
  }).filter((label): label is string => Boolean(label))
  return labels.length
    ? labels.join(' · ')
    : record.detections.length ? `${record.detections.length} 个检测目标` : '尚未运行检测'
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' }).format(new Date(value))
}

function formatTime(value?: string): string {
  if (!value) return '时间未识别'
  return value.replace('T', ' ')
}

const navItems: { key: WorkspaceView; label: string; symbol: string }[] = [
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
      <div v-if="detectorLoading" class="detector-loading-banner" role="status" aria-live="polite">
        <span class="detector-loading-spinner"></span>
        <div><b>SpeciesNet 模型正在加载</b><small>首次启动可能需要数分钟；加载完成后即可运行检测。</small></div>
      </div>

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
              <button class="button button-outline" @click="backupInput?.click()">导入项目备份 <span>↥</span></button>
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
            <div v-if="projects.length" class="project-list-actions">
              <button class="text-button" @click="toggleAllProjectSelection">
                {{ selectedProjectIds.length === projects.length ? '取消全选' : '全选项目' }}
              </button>
              <button class="text-button danger-text" :disabled="!selectedProjectIds.length" @click="deleteSelectedProjects">
                删除所选 <span v-if="selectedProjectIds.length">({{ selectedProjectIds.length }})</span>
              </button>
            </div>
          </div>

          <div v-if="projects.length" class="project-grid">
            <article v-for="(project, index) in projects" :key="project.id" class="project-card" :class="{ 'project-card-featured': index === 0, 'project-card-selected': selectedProjectIds.includes(project.id) }">
              <label class="project-select-control">
                <input
                  type="checkbox"
                  :checked="selectedProjectIds.includes(project.id)"
                  :aria-label="`选择项目 ${project.name}`"
                  @change="toggleProjectSelection(project.id)"
                />
              </label>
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
            <span><small>相机时区</small><b>{{ currentProject.timezoneOffset || '未设置' }}</b></span>
            <span><small>数据许可证</small><b>{{ projectDataLicenseLabel }}</b></span>
            <span><small>影像许可证</small><b>{{ projectMediaLicenseLabel }}</b></span>
            <button class="text-button" @click="openProjectExportSettings">项目导出设置</button>
            <button class="text-button danger-text" @click="deleteCurrentProject">删除项目</button>
          </div>
          <div class="stats-grid">
            <button type="button" class="stat-card stat-card-dark stat-card-action" @click="openReviewFromStat('all')"><span class="stat-label">影像总数</span><b>{{ records.length.toLocaleString() }}</b><small>本地影像记录</small><span class="stat-decor">▧</span></button>
            <button type="button" class="stat-card stat-card-action" @click="openReviewFromStat('reviewed')"><span class="stat-label">已完成审核</span><b>{{ reviewedRecords.toLocaleString() }}</b><small>{{ records.length ? `${Math.round(reviewedRecords / records.length * 100)}% 完成率` : '导入影像后开始审核' }}</small><span class="stat-decor green-decor">✓</span></button>
            <button type="button" class="stat-card stat-card-action" @click="openReviewFromStat('pending')"><span class="stat-label">等待审核</span><b>{{ pendingRecords.toLocaleString() }}</b><small>待人工复核</small><span class="stat-decor amber-decor">◷</span></button>
            <button type="button" class="stat-card stat-card-action" @click="view = 'map'"><span class="stat-label">位点数量</span><b>{{ currentProject.sites.length.toLocaleString() }}</b><small>已配置调查点位</small><span class="stat-decor blue-decor">⌖</span></button>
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
              <span class="file-thumb">{{ record.annotation?.isFalseTrigger ? '○' : '▧' }}</span><span><b>{{ record.fileName }}</b><small>{{ record.cameraId || '相机待识别' }} · {{ formatTime(record.captureTime) }}</small></span><span class="record-status" :class="isImageReviewed(record) ? 'status-reviewed' : 'status-pending'">{{ isImageReviewed(record) ? '已审核' : '待审核' }}</span><span>↗</span>
            </button>
          </div>
        </section>

        <section v-else-if="view === 'review'" class="review-view">
          <div class="review-topline">
            <div class="review-heading">
              <div><div class="eyebrow"><span class="eyebrow-dot"></span> REVIEW WORKSPACE</div><h1>影像审核 <span class="heading-count">{{ filteredRecords.length }}</span></h1></div>
              <div class="review-heading-actions">
                <button v-if="reviewLayout === 'single'" type="button" class="button button-outline button-small review-back-button" @click="reviewLayout = 'list'">← 返回照片墙</button>
              </div>
            </div>
            <div class="review-tools">
              <button class="button button-outline button-small" :disabled="busy" @click="imageInput?.click()">＋ 添加影像</button>
              <button class="button button-outline button-small" :disabled="busy" @click="directoryInput?.click()">▤ 选择文件夹</button>
              <button class="button button-dark button-small" :disabled="!filteredPendingRecords.length || busy || detectorLoading" @click="runDetection(filteredPendingRecords)">▷ 检测未审核影像（{{ filteredPendingRecords.length }}）</button>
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
            <button v-if="siteFilter" class="text-button bind-button" :disabled="busy" title="应用到匹配其他筛选条件的影像，位点筛选器本身作为目标位点" @click="bindSiteToAll">将目标位点应用到筛选影像</button>
          </div>

          <div v-if="busy" class="detection-progress">
            <div><span>检测队列 · 运行期间标注只读</span><b>{{ detectionProgress }} / {{ detectionTotal }}</b></div><div class="progress-track"><span :style="{ width: detectionTotal ? `${detectionProgress / detectionTotal * 100}%` : '0%' }"></span></div>
            <button @click="detectionPaused = !detectionPaused">{{ detectionPaused ? '继续' : '暂停' }}</button><button @click="detectionCancelled = true">取消</button>
          </div>
          <div v-if="failedDetectionIds.length && !busy" class="failed-banner"><span>{{ failedDetectionIds.length }} 张影像推理失败</span><button @click="runDetection(records.filter(record => failedDetectionIds.includes(record.id)))">重试失败项</button></div>

          <div v-if="reviewLayout === 'list'" class="review-list-view">
            <div class="review-list-toolbar">
              <label class="review-list-select-all">
                <input type="checkbox" :checked="reviewListPageSelected" :disabled="busy || !reviewListPageRecords.length" @change="toggleReviewListPageSelection" />
                <span>选择本页</span>
              </label>
              <span class="review-list-selection-count">已选 {{ selectedReviewRecords.length }} 张</span>
              <div class="review-list-actions">
                <button class="button button-outline button-small" :disabled="busy || !selectedReviewRecords.length || detectorLoading" @click="runDetection(selectedReviewRecords)">检测所选</button>
                <button class="button button-outline button-small" :disabled="busy || !selectedReviewRecords.length" @click="batchMarkFalseTrigger">标记所选为空拍</button>
                <button v-if="selectedReviewRecords.some(record => record.annotation || record.detections.some(detection => detection.annotation))" class="button button-outline button-small" :disabled="busy" @click="batchEditNotes">修改所选备注</button>
                <button v-if="selectedReviewRecords.some(record => record.annotation || record.detections.some(detection => detection.annotation))" class="button button-outline button-small danger-text" :disabled="busy" @click="batchClearAnnotations">清除所选标注</button>
                <button class="button button-outline button-small danger-text" :disabled="busy || !selectedReviewRecords.length" @click="deleteSelectedImages">删除所选</button>
              </div>
            </div>
            <div v-if="reviewListPageRecords.length" class="review-image-list">
              <article
                v-for="record in reviewListPageRecords"
                :key="record.id"
                class="review-image-row"
                :class="{ 'review-image-row-selected': selectedReviewImageIds.includes(record.id) }"
              >
                <label class="review-image-select">
                  <input
                    type="checkbox"
                    :checked="selectedReviewImageIds.includes(record.id)"
                    :disabled="busy"
                    :aria-label="`选择影像 ${record.fileName}`"
                    @change="toggleReviewImageSelection(record.id)"
                  />
                </label>
                <button type="button" class="review-image-open" @click="openReviewImage(record.id)">
                  <span class="review-image-thumb">
                    <img v-if="reviewThumbnailUrls.get(record.id)" :src="reviewThumbnailUrls.get(record.id)" :alt="record.fileName" loading="lazy" />
                    <span v-else class="review-image-placeholder">{{ hasImageSource(record) ? '载入预览…' : '未关联原图' }}</span>
                    <span :class="['record-status', isImageReviewed(record) ? 'status-reviewed' : 'status-pending']">{{ isImageReviewed(record) ? '已审核' : '待审核' }}</span>
                  </span>
                  <span class="review-image-copy">
                    <span class="review-image-file">{{ record.fileName }}</span>
                    <span class="review-image-details">{{ record.cameraId || '相机待识别' }} · {{ currentProject.sites.find(site => site.siteId === record.siteId)?.siteName || record.siteId || '位点未绑定' }} · {{ formatTime(record.captureTime) }}</span>
                    <span class="review-image-summary">{{ reviewListSummary(record) }}</span>
                    <span class="review-image-detections">{{ record.detections.length }} 个检测目标</span>
                  </span>
                </button>
              </article>
            </div>
            <div v-else class="review-list-empty">当前筛选条件下没有影像。</div>
            <div class="review-list-pagination" aria-label="影像列表分页">
              <button class="button button-outline button-small" :disabled="busy || reviewListPage === 0" @click="setReviewListPage(reviewListPage - 1)">上一页</button>
              <label class="review-pagination-field">
                <span>第</span>
                <input type="number" min="1" step="1" :max="reviewListPageCount" :value="reviewListPage + 1" :disabled="busy || !filteredRecords.length" aria-label="页码" @change="handleReviewListPageInput" />
                <span>/ {{ reviewListPageCount }} 页</span>
              </label>
              <span>共 {{ filteredRecords.length }} 张</span>
              <label class="review-pagination-field">
                <span>每页</span>
                <input class="review-pagination-size-input" type="number" min="1" step="1" :value="reviewListPageSize" :disabled="busy" aria-label="每页影像数" @change="handleReviewListPageSizeInput" />
                <span>张</span>
              </label>
              <button class="button button-outline button-small" :disabled="busy || reviewListPage >= reviewListPageCount - 1" @click="setReviewListPage(reviewListPage + 1)">下一页</button>
            </div>
          </div>

          <template v-else>
          <input ref="reattachInput" class="visually-hidden" type="file" accept=".jpg,.jpeg,image/jpeg" @change="reattachCurrentImage" />
          <div v-if="currentRecord" class="review-layout">
            <section class="image-stage">
              <div class="stage-topbar"><div><span class="stage-live-dot"></span>{{ currentRecord.cameraId || '相机未识别' }}<span class="stage-divider">/</span>{{ currentRecord.siteId || '位点未绑定' }}</div><div><span>{{ currentIndex + 1 }} <i>/</i> {{ filteredRecords.length }}</span><button title="上一张" :disabled="currentIndex === 0" @click="goToPrevious">←</button><button title="下一张" :disabled="currentIndex >= filteredRecords.length - 1" @click="goToNext">→</button><button class="delete-image-button" title="删除当前影像记录；不会删除原始文件" :disabled="busy" @click="deleteCurrentImage">删除影像</button></div></div>
              <div ref="imageCanvasElement" class="image-canvas">
                <img v-if="currentFileUrl" :src="currentFileUrl" :alt="currentRecord.fileName" @load="updateImageAspectRatio" />
                <div v-else class="image-placeholder"><div class="placeholder-landscape"><span class="placeholder-moon"></span><span class="placeholder-hill"></span><span class="placeholder-hill second-hill"></span><span class="placeholder-tree">♠</span><span class="placeholder-animal">⌁</span></div><div class="placeholder-caption"><span>影像预览不可用</span><small>{{ imageUnavailableHint(currentRecord) }}</small><div class="placeholder-actions"><button :disabled="busy" @click.stop="reattachInput?.click()">关联到此记录</button><button :disabled="busy" @click.stop="imageInput?.click()">重新选择影像</button><button :disabled="busy" @click.stop="directoryInput?.click()">重新选择文件夹</button></div></div></div>
                <svg v-if="currentFileUrl && currentImageAspectRatio && currentRecord.detections.length" class="detection-overlay" :viewBox="`0 0 ${detectionOverlayWidth} ${detectionOverlayHeight}`" preserveAspectRatio="xMidYMid meet">
                  <g
                    v-for="(detection, index) in visibleDetections"
                    :key="index"
                    :class="{ 'bbox-target-selected': currentRecord.detections.length > 1 && selectedDetectionIndex === currentRecord.detections.indexOf(detection) }"
                  >
                    <rect :x="detection.bbox[0] * detectionOverlayWidth" :y="detection.bbox[1] * detectionOverlayHeight" :width="(detection.bbox[2] - detection.bbox[0]) * detectionOverlayWidth" :height="(detection.bbox[3] - detection.bbox[1]) * detectionOverlayHeight" fill="none" stroke="#a8e1ae" stroke-width="2" />
                    <text :x="detection.bbox[0] * detectionOverlayWidth" :y="Math.max(detection.bbox[1] * detectionOverlayHeight - 6, 12)" class="bbox-label">{{ detectionOverlayLabel(detection) }}</text>
                  </g>
                </svg>
                <span class="stage-counter">{{ currentRecord.detections.length }} 个检测目标</span>
                <span v-if="isImageReviewed(currentRecord)" class="reviewed-stamp">✓ 已审核</span>
              </div>
              <div class="image-caption"><div><b>{{ currentRecord.fileName }}</b><span>{{ currentRecord.filePath }}</span></div><div class="image-time">{{ formatTime(currentRecord.captureTime) }}</div></div>
              <div class="sequence-strip"><span>相邻影像</span><button v-for="(record, index) in filteredRecords.slice(Math.max(currentIndex - 2, 0), currentIndex + 3)" :key="record.id" :class="{ 'sequence-active': record.id === currentRecord.id }" @click="currentIndex = filteredRecords.findIndex(item => item.id === record.id)"><span>{{ String(index + 1).padStart(2, '0') }}</span><b>{{ record.fileName.slice(-13) }}</b></button></div>
            </section>

            <aside class="annotation-panel">
              <div class="annotation-panel-header"><div><div class="eyebrow muted-eyebrow">ANNOTATION</div><h2>审核与标注</h2></div><span :class="['record-status', isImageReviewed(currentRecord) ? 'status-reviewed' : 'status-pending']">{{ isImageReviewed(currentRecord) ? '已审核' : '待审核' }}</span></div>
              <div class="panel-scroll" :inert="busy">
                <div v-if="currentRecord.detections.length > 1" class="form-section detection-review-section">
                  <label class="field-label">检测目标 <span>逐框标注 · {{ currentRecord.detections.length }} 个</span></label>
                  <div class="detection-review-list">
                    <button
                      v-for="(detection, index) in currentRecord.detections"
                      :key="detection.id || `${currentRecord.id}-detection-${index}`"
                      type="button"
                      class="detection-review-item"
                      :class="{ selected: selectedDetectionIndex === index }"
                      :aria-pressed="selectedDetectionIndex === index"
                      @click="selectDetection(index)"
                    >
                      <b>目标 {{ index + 1 }} · {{ detectionReviewCategory(currentRecord, detection) === 'false-trigger' ? '误检' : detectionReviewCategory(currentRecord, detection) === 'animal' ? '动物' : detectionReviewCategory(currentRecord, detection) === 'person' ? '人员' : '车辆' }}</b>
                      <small>{{ detectionReviewLabel(currentRecord, detection) }}</small>
                      <span>{{ detectionReviewStatus(currentRecord, detection) }}</span>
                    </button>
                  </div>
                  <small class="field-hint">切换目标不会立即保存；点击保存可一次提交本张影像的所有目标标注。</small>
                </div>
                <div class="form-section"><label class="field-label">判定结果 <span v-if="selectedDetectionIndex === null">整张影像</span><span v-else-if="currentRecord.detections.length > 1">目标 {{ selectedDetectionIndex + 1 }}</span></label>
                  <div class="category-grid">
                    <button :class="{ selected: form.category === 'animal' }" @click="form.category = 'animal'"><span>♧</span>动物 <kbd>A</kbd></button>
                    <button :class="{ selected: form.category === 'person' }" @click="form.category = 'person'"><span>♙</span>人员 <kbd>P</kbd></button>
                    <button :class="{ selected: form.category === 'vehicle' }" @click="form.category = 'vehicle'"><span>▰</span>车辆 <kbd>V</kbd></button>
                    <button
                      v-if="selectedDetectionIndex !== null"
                      :class="{ selected: form.category === 'false-trigger' }"
                      @click="form.category = 'false-trigger'"
                    ><span>◌</span>当前目标误检</button>
                    <button
                      v-else
                      :class="{ selected: form.category === 'false-trigger' }"
                      @click="form.category = 'false-trigger'"
                    ><span>◌</span>整张影像假触发 <kbd>D</kbd></button>
                  </div>
                  <button
                    v-if="selectedDetectionIndex !== null"
                    type="button"
                    class="text-button danger-text image-false-trigger"
                    @click="markImageFalseTrigger"
                  >将整张影像标记为假触发</button>
                  <small v-if="selectedDetectionIndex !== null" class="field-hint">
                    {{ form.category === 'false-trigger' ? '只将当前检测框标记为误检；其他目标不受影响。' : '若整张影像没有真实目标，可单独将整张影像标记为假触发。' }}
                  </small>
                </div>
                <div v-if="form.category === 'animal'" class="form-section species-section">
                  <div class="species-section-heading"><label class="field-label" for="taxon-name">物种中文名 <span>可选</span></label><SpeciesPicker :project="currentProject" :persist="persistProject" @updated="updateProjectFromTaxonomy" @select="Object.assign(form, $event)" /></div>
                  <input id="taxon-name" v-model="form.taxonName" type="text" placeholder="输入中文名" />
                  <div class="field-pair species-core-fields"><label><span>学名 <i>可选</i></span><input id="scientific-name" v-model="form.scientificName" class="field-secondary" placeholder="如 Didelphis virginiana" /></label><label><span>数量</span><input v-model.number="form.count" type="number" min="1" step="1" /></label></div>
                </div>
                <div class="detection-box">
                  <div class="detection-head"><span class="detection-icon">✳</span><div><b>{{ form.category === 'animal' ? 'SpeciesNet 检测与物种分类' : '目标检测' }}</b><small v-if="currentRecord.detections.length > 1">当前目标 {{ selectedDetectionIndex === null ? '—' : selectedDetectionIndex + 1 }} / {{ currentRecord.detections.length }}</small><small v-else-if="!currentRecord.detections.length">{{ currentRecord.status === 'detected' ? '未发现目标' : '尚未运行检测' }}</small></div><button title="对当前影像运行检测" :disabled="busy || !hasImageSource(currentRecord) || detectorLoading" @click="runDetection()">↻</button></div>
                  <div v-if="form.category === 'animal' && (speciesPredictions.length || speciesCandidatePredictions.length)" class="species-predictions">
                    <div v-for="(detection, index) in speciesPredictions" :key="index" class="species-prediction-row">
                      <div><b :title="bilingualSpeciesName(detection.speciesPrediction)">{{ bilingualSpeciesName(detection.speciesPrediction) }}</b><small>综合 · {{ detection.speciesPrediction?.taxonRank || '分类候选' }} · {{ confidencePercent(detection.speciesPrediction?.confidence || 0) }}</small></div>
                      <button @click="applySpeciesSuggestion(detection)">填入标注</button>
                    </div>
                    <details v-if="speciesCandidatePredictions.length" class="species-candidate-group">
                      <summary>其他物种候选 · {{ speciesCandidatePredictions.length }} 条</summary>
                      <small class="field-hint">分类器原始物种候选；未经过层级合并，分数不可与综合置信度直接比较。</small>
                      <div v-for="(item, index) in speciesCandidatePredictions" :key="index" class="species-prediction-row">
                        <div><b :title="bilingualSpeciesName(item.candidate)">{{ bilingualSpeciesName(item.candidate) }}</b><small>{{ item.candidate.taxonRank || '物种候选' }} · 原始分 {{ confidencePercent(item.candidate.confidence) }}</small></div>
                        <button @click="applySpeciesSuggestion(item.detection, item.candidate)">填入标注</button>
                      </div>
                    </details>
                    <small class="field-hint">阈值以上的综合分类会自动填入未保存草稿；仍需人工核验并点击保存，才会成为已审核标注。</small>
                  </div>
                  <details class="detector-settings">
                    <summary>检测设置</summary>
                    <label v-if="form.category === 'animal'" class="threshold-control"><span>SpeciesNet 综合置信度阈值</span><b>{{ confidencePercent(speciesConfidenceThreshold) }}</b><input v-model.number="speciesConfidenceThreshold" aria-label="SpeciesNet 置信度阈值" type="range" min="0" max="1" step="0.05" /></label>
                    <div class="detector-config"><input v-model="detectorUrl" aria-label="推理服务地址" /><button @click="checkDetector">测试连接</button></div>
                  </details>
                </div>
                <ManualObservations :record="currentRecord" :project="currentProject" :persist-project="persistProject" :save="saveManualObservation" @project-updated="updateProjectFromTaxonomy" />
                <details class="form-section review-fold review-metadata">
                  <summary class="review-fold-summary"><b>相机、时间与位点</b><small>{{ form.cameraId || '相机待填写' }} · {{ form.captureTime ? formatTime(form.captureTime) : '时间待填写' }} · {{ currentProject.sites.find(site => site.siteId === form.siteId)?.siteName || form.siteId || '位点未选' }}</small></summary>
                  <div class="review-fold-body">
                    <label class="field-label">相机与时间 <span>可手动修正</span></label><div class="metadata-edit"><input v-model="form.cameraId" aria-label="相机编号" placeholder="相机编号" /><input v-model="form.captureTime" aria-label="拍摄时间" type="datetime-local" step="1" /></div>
                    <label class="field-label" for="site-select">调查位点 <span>可选</span></label><select id="site-select" v-model="form.siteId"><option value="">选择一个位点</option><option v-for="site in currentProject.sites" :key="site.siteId" :value="site.siteId">{{ site.siteName }} · {{ site.siteId }}</option></select><small v-if="!currentProject.sites.length" class="field-hint">可在项目概览导入位点 CSV 清单。</small>
                  </div>
                </details>
                <details class="form-section review-fold review-extra">
                  <summary class="review-fold-summary"><b>更多标注信息</b><small>{{ extraAnnotationSummary }}</small></summary>
                  <div class="review-fold-body">
                    <template v-if="form.category === 'animal'">
                      <label class="field-label" for="english-name">英文俗名 <span>可选</span></label><input id="english-name" v-model="form.englishName" placeholder="如 Virginia opossum" />
                      <label class="field-label" for="individual-id">个体标记 <span>可选</span></label><input id="individual-id" v-model="form.individualId" placeholder="如 豹猫 #01" />
                    </template>
                    <label class="field-label" for="notes">行为 / 调查备注 <span>可选</span></label><textarea id="notes" v-model="form.notes" rows="3" placeholder="记录行为、环境或其他观察…"></textarea>
                    <label class="field-label" for="annotator">标注人 <span>可选</span></label><input id="annotator" v-model="form.annotatedBy" placeholder="姓名或团队" />
                  </div>
                </details>
              </div>
              <div class="annotation-actions"><button class="button button-primary action-save" :disabled="busy" @click="saveAnnotation(true)">保存并下一张 <kbd>Space</kbd></button><button class="button button-outline action-save-later" :disabled="busy" @click="saveAnnotation()">保存 <kbd>S</kbd></button></div>
            </aside>
          </div>
          <div v-else class="review-empty"><div class="empty-illustration small-illustration"><div class="sun"></div><div class="hill hill-back"></div><div class="hill hill-front"></div><div class="camera-illustration">⌖</div></div><h2>{{ records.length ? '没有符合条件的影像' : '还没有导入影像' }}</h2><p>{{ records.length ? '调整筛选条件，或导入更多影像。' : '选择 JPG/JPEG 影像或整个文件夹，开始整理调查资料。' }}</p><div><button class="button button-primary" @click="imageInput?.click()">选择影像</button><button class="button button-outline" @click="directoryInput?.click()">选择文件夹</button></div></div>
          </template>
        </section>

        <section v-else-if="view === 'map'" class="page-content map-page">
          <div class="page-title-row">
            <div><div class="eyebrow"><span class="eyebrow-dot"></span> SITE OVERVIEW</div><h1>位点地图</h1><p class="page-intro">查看项目位点分布，或加载本地 PMTiles 离线底图；地图文件不会上传。</p></div>
            <div class="map-actions">
              <button class="button button-outline" :disabled="defaultPMTilesLoading" @click="mapFileInput?.click()">{{ defaultPMTilesLoading ? '加载默认地图…' : localPMTilesMap ? '更换本地地图' : '加载本地 PMTiles' }}</button>
              <button class="button button-outline" @click="downloadSiteCsvSample">下载位点 CSV 样例</button>
              <button class="button button-outline" @click="siteFileInput?.click()">＋ 导入位点 CSV</button>
              <input ref="mapFileInput" class="visually-hidden" type="file" accept=".pmtiles,application/octet-stream" @change="loadLocalMap" />
              <input ref="siteFileInput" class="visually-hidden" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" @change="loadSiteList" />
            </div>
          </div>
          <div class="map-layout">
            <div class="map-panel">
              <div ref="mapElement" class="map-canvas"></div>
              <div class="map-controls" role="toolbar" aria-label="地图控制">
                <button class="map-control-button" type="button" title="放大" aria-label="放大地图" @click="zoomMapIn">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" /></svg>
                </button>
                <button class="map-control-button" type="button" title="缩小" aria-label="缩小地图" @click="zoomMapOut">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14" /></svg>
                </button>
                <button class="map-control-button" type="button" title="复位视图" aria-label="复位地图视图" @click="resetMapView">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></svg>
                </button>
                <button
                  class="map-control-button"
                  type="button"
                  :title="isMapFullscreen ? '退出全屏' : '全屏'"
                  :aria-label="isMapFullscreen ? '退出地图全屏' : '地图全屏'"
                  @click="toggleMapFullscreen"
                >
                  <svg v-if="!isMapFullscreen" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M3 16v3a2 2 0 0 0 2 2h3" /></svg>
                  <svg v-else viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 3v5H3M21 8h-5V3M3 16h5v5M16 21v-5h5" /></svg>
                </button>
              </div>
              <div v-if="!currentProject.sites.length" class="map-empty-overlay"><span>⌖</span><b>还没有调查位点</b><small>导入 CSV 清单，在地图上查看样点分布。</small><button class="button button-primary button-small" @click="siteFileInput?.click()">导入位点 CSV</button></div>
              <div class="map-legend"><span><i class="legend-dot green"></i>有已审核记录</span><span><i class="legend-dot amber"></i>暂无已审核记录</span><span class="map-local-tag">◈ {{ localPMTilesMap ? '本地离线底图' : '本地坐标图' }}</span></div>
            </div>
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
                  <span v-if="localPMTilesMap.isProtomapsBasemap"></span>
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
          <div class="page-title-row"><div><div class="eyebrow"><span class="eyebrow-dot"></span> DATA QUALITY</div><h1>数据质控</h1><p class="page-intro">在导出前检查元数据完整性、坐标、时间和重复影像。</p></div><button class="button button-outline" @click="recheckQuality">↻ 重新检查</button></div>
          <div class="quality-summary"><div class="quality-symbol" :class="{ 'quality-ok': qualityIssues.length === 0 && records.length }">{{ qualityIssues.length ? '!' : '✓' }}</div><div><b>{{ qualityIssues.length ? `${qualityIssues.length} 项需要检查` : records.length ? '当前数据检查通过' : '等待导入数据' }}</b><small>{{ records.length ? `检查了 ${records.length} 条影像记录与 ${currentProject.sites.length} 个位点` : '导入影像或位点清单后会显示检查结果' }}</small></div><span class="quality-count">{{ qualityIssues.length.toString().padStart(2, '0') }} <small>ISSUES</small></span></div>
          <div class="quality-metrics"><article><span>待补元数据影像</span><b>{{ unresolvedRecords.length }}</b><small>缺少时间或相机编号</small></article><article><span>缺少位点</span><b>{{ records.filter(record => isImageReviewed(record) && !record.annotation?.isFalseTrigger && !record.siteId).length }}</b><small>已审核的观察记录</small></article><article><span>布设信息缺失</span><b>{{ currentProject.sites.filter(site => !site.deploymentStart || !site.deploymentEnd).length }}</b><small>位点起止时间</small></article><article><span>未来时间</span><b>{{ qualityIssues.filter(issue => issue.type === 'time').length }}</b><small>拍摄时间超过当前日期</small></article></div>
          <div class="panel issue-panel"><div class="panel-heading"><div><div class="eyebrow muted-eyebrow">REVIEW ITEMS</div><h2>需要关注 <span>{{ qualityIssues.length }}</span></h2></div><span v-if="qualityIssues.length" class="issue-label">建议导出前检查</span></div>
            <div v-if="qualityIssues.length" class="issue-list"><button v-for="(issue, index) in qualityIssues" :key="`${issue.title}-${index}`" class="issue-row" @click="openQualityIssue(issue)"><span class="issue-warning">{{ issue.type === 'duplicate' ? '⧉' : '!' }}</span><span><b>{{ issue.title }}</b><small>{{ issue.detail }}</small></span><span class="issue-type">{{ issue.type === 'metadata' ? '元数据' : issue.type === 'camera' ? '相机' : issue.type === 'site' ? '位点' : issue.type === 'time' || issue.type === 'timezone' ? '时间' : issue.type === 'deployment' ? '布设' : issue.type === 'taxon' ? '分类' : issue.type === 'license' ? '许可证' : issue.type === 'empty-run' ? '空拍提示' : '重复' }}</span><span>→</span></button></div>
            <div v-else class="all-clear"><span>✓</span><b>{{ records.length ? '没有发现需要处理的问题' : '等待影像导入' }}</b><small>{{ records.length ? '你可以继续审核或导出数据。' : '导入影像后会自动检查元数据。' }}</small></div>
          </div>
          <div class="quality-footnote">自动检查仅作提示：连续空拍不阻止导出；请在导出前自行核对物种和坐标基准。</div>
        </section>

        <section v-else class="page-content export-page">
          <div class="page-title-row"><div><div class="eyebrow"><span class="eyebrow-dot"></span> EXPORT DATA</div><h1>导出调查数据</h1><p class="page-intro">将已人工复核的数据打包为可交换格式。原始照片不会包含在导出文件中。</p></div><span class="export-ready"><i></i> 本地生成 · 不经服务器</span></div>
          <div class="export-summary"><div class="summary-icon">⇧</div><div><b>{{ reviewedRecords }} 张已审核影像</b><small>各格式导出行数可能不同：Camtrap DP 媒体表按影像计，观察表包含整图空拍 blank、排除单框误检；DwC-A 只收录动物；Excel 按已复核观察列出，包含误检标记。项目备份包含全部标注和检测结果。</small></div><button class="text-button" @click="view = 'quality'">查看质控报告 →</button></div>
          <div v-if="exportLicenseWarning" class="export-warning" role="status">
            <span>!</span>
            <div><b>{{ exportLicenseWarning.title }}</b><small>{{ exportLicenseWarning.detail }}</small></div>
            <button class="text-button" @click="openProjectExportSettings">设置许可证</button>
          </div>
          <div v-if="camtrapExportWarnings.length" class="export-warning" role="status">
            <span>!</span>
            <div><b>Camtrap DP 有 {{ camtrapExportWarnings.length }} 项必填信息缺失或无效</b><small>仍可继续导出，但生成的数据包可能无法通过标准校验。请查看质控报告补充位点、布设时间、拍摄时间或媒体路径。</small></div>
            <button class="text-button" @click="view = 'quality'">查看问题</button>
          </div>
          <div class="export-grid">
            <article class="export-card export-featured"><div class="export-card-top"><span class="export-file-icon camtrap-icon">DP</span><span class="standard-tag">RECOMMENDED</span></div><div class="eyebrow muted-eyebrow">CAMERA TRAP DATA PACKAGE</div><h2>Camtrap DP</h2><p>面向红外相机调查的开放数据包，包含位点、影像索引与人工复核观测。适合项目归档和生态平台交换。</p><div class="export-includes"><span>deployments.csv</span><span>media.csv</span><span>observations.csv</span></div><button class="button button-dark" :disabled="!reviewedRecords" @click="exportSafely('camtrap')">导出 Camtrap DP <span>↗</span></button><small class="export-card-note">只包含元数据与标注，不包含原始照片。</small></article>
            <article class="export-card"><div class="export-card-top"><span class="export-file-icon dwc-icon">DwC</span><span class="version-tag">DARWIN CORE</span></div><div class="eyebrow muted-eyebrow">DARWIN CORE ARCHIVE</div><h2>DwC-A</h2><p>输出 occurrence 主表、multimedia 与 measurementOrFact 扩展，可用于 GBIF IPT 等生物多样性数据工作流。</p><div class="export-includes"><span>occurrence.txt</span><span>multimedia.txt</span><span>measurementOrFact.txt</span></div><button class="button button-outline" :disabled="!reviewedRecords" @click="exportSafely('dwca')">导出 DwC-A <span>↗</span></button><small class="export-card-note">提交 GBIF 前请检查许可证与分类信息。</small></article>
            <article class="export-card"><div class="export-card-top"><span class="export-file-icon xlsx-icon">XLS</span><span class="version-tag">SPREADSHEET</span></div><div class="eyebrow muted-eyebrow">DOMESTIC FIELD LOG</div><h2>调查台账 Excel</h2><p>便于日常汇总和报告整理的调查记录表，包含相机、位点、时间和物种标注信息。</p><div class="export-includes"><span>.xlsx</span><span>中文字段</span><span>已审核记录</span></div><button class="button button-outline" :disabled="!reviewedRecords" @click="exportSafely('excel')">导出台账 <span>↗</span></button><small class="export-card-note">使用 Excel 或兼容表格软件打开。</small></article>
          </div>
          <div class="backup-card"><span class="backup-icon">◫</span><div><b>项目备份包</b><small>将项目配置、位点、全部标注和检测框导出为 JSON。导入另一台设备后，需重新选择原始影像。</small></div><button class="button button-outline button-small" @click="exportSafely('backup')">下载 JSON 备份 <span>↗</span></button></div>
          <div class="export-disclaimer"><span>◈</span><div><b>隐私与数据说明</b><p>所有数据包由浏览器本地生成。为保护影像隐私，原始图片不会被添加到数据包，也不会上传到 Wild Sift 或其他服务器。CSV/Archive 字段映射为 MVP 实现，正式提交外部平台前请使用对应官方校验器复核。</p></div></div>
        </section>
      </template>

      <footer v-if="currentProject" class="page-footer"><span>WILD SIFT <i>·</i> 本地优先影像工作台</span><span>原图不上传 <i>·</i> 数据保存在本机</span></footer>
    </main>

    <div v-if="showProjectForm" class="modal-backdrop" @click.self="showProjectForm = false">
      <form class="project-modal" @submit.prevent="createProject">
        <div class="modal-heading"><div><div class="eyebrow"><span class="eyebrow-dot"></span> NEW SURVEY</div><h2>新建调查项目</h2><p>项目信息仅保存在本机。</p></div><button type="button" class="modal-close" aria-label="关闭" @click="showProjectForm = false">×</button></div>
        <label class="modal-field"><span>项目名称 <i>*</i></span><input v-model="projectForm.name" autofocus required placeholder="例如：2026 年秋季兽类监测" /></label>
        <div class="modal-field-row"><label class="modal-field"><span>调查负责人</span><input v-model="projectForm.lead" placeholder="姓名或团队" /></label><label class="modal-field year-field"><span>调查年份</span><input v-model.number="projectForm.year" type="number" min="1900" max="2200" /></label></div>
        <label class="modal-field"><span>调查区域</span><input v-model="projectForm.region" placeholder="保护区 / 样区名称" /></label>
        <label class="modal-field"><span>备注</span><textarea v-model="projectForm.notes" rows="2" placeholder="本次调查的补充说明…" /></label>
        <div class="modal-field-row"><label class="modal-field"><span>相机时区 <i>导出必需</i></span><select v-model="projectForm.timezoneOffset"><option value="">未知</option><option value="Z">UTC</option><option value="+08:00">UTC+08:00</option><option value="+07:00">UTC+07:00</option><option value="+09:00">UTC+09:00</option><option value="+01:00">UTC+01:00</option><option value="-05:00">UTC-05:00</option><option value="-06:00">UTC-06:00</option></select></label><label class="modal-field"><span>调查设计</span><select v-model="projectForm.samplingDesign"><option value="opportunistic">机会布设</option><option value="targeted">目标物种</option><option value="simpleRandom">简单随机</option><option value="systematicRandom">系统随机</option><option value="clusteredRandom">集群随机</option><option value="experimental">实验设计</option></select></label></div>
        <div class="modal-field-row license-field-row"><label class="modal-field"><span>数据许可证</span><select v-model="projectForm.dataLicense" aria-label="数据许可证"><option value="">未设置</option><option v-for="license in DATA_LICENSE_OPTIONS" :key="license.value" :value="license.value">{{ license.label }}</option></select><small class="field-hint">用于项目元数据；仅在你有权授权时选择公开许可。</small></label><label class="modal-field"><span>影像许可证</span><select v-model="projectForm.mediaLicense" aria-label="影像许可证"><option value="">未设置</option><option v-for="license in DATA_LICENSE_OPTIONS" :key="license.value" :value="license.value">{{ license.label }}</option></select><small class="field-hint">用于引用的原始照片；未授权公开时请选择“不公开”。</small></label></div>
        <div class="site-import-row"><div><b>预定义位点</b><small>{{ projectForm.sites.length ? `已载入 ${projectForm.sites.length} 个位点` : 'CSV 可含布设开始 / 结束时间（ISO 8601）' }}</small></div><button type="button" class="button button-outline button-small" @click="modalSiteFileInput?.click()">导入 CSV</button><input ref="modalSiteFileInput" class="visually-hidden" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" @change="loadSiteList" /></div>
        <div class="modal-actions"><button type="button" class="button button-outline" @click="showProjectForm = false">取消</button><button type="submit" class="button button-primary">创建项目 <span>→</span></button></div>
      </form>
    </div>

    <div v-if="showProjectTimezoneModal" class="modal-backdrop" @click.self="showProjectTimezoneModal = false">
      <form class="project-modal timezone-settings-modal" @submit.prevent="saveProjectExportSettings">
        <div class="modal-heading"><div><div class="eyebrow"><span class="eyebrow-dot"></span> PROJECT SETTINGS</div><h2>项目导出设置</h2><p>设置相机时区、项目数据和原图许可。</p></div><button type="button" class="modal-close" aria-label="关闭" @click="showProjectTimezoneModal = false">×</button></div>
        <label class="modal-field"><span>相机时区 <i>导出必需</i></span><input v-model="projectTimezoneDraft" placeholder="如 +08:00、-05:00 或 Z" /><small class="field-hint">留空表示未知；请勿猜测时区。支持 Z 或有效的 UTC 偏移 ±HH:MM。</small></label>
        <div class="modal-field-row license-field-row"><label class="modal-field"><span>数据许可证</span><select v-model="projectDataLicenseDraft" aria-label="数据许可证"><option value="">未设置</option><option v-for="license in DATA_LICENSE_OPTIONS" :key="license.value" :value="license.value">{{ license.label }}</option></select><small class="field-hint">用于项目元数据；公开提交前确认你有权授权。</small></label><label class="modal-field"><span>影像许可证</span><select v-model="projectMediaLicenseDraft" aria-label="影像许可证"><option value="">未设置</option><option v-for="license in DATA_LICENSE_OPTIONS" :key="license.value" :value="license.value">{{ license.label }}</option></select><small class="field-hint">用于引用的原始照片；未授权公开时请选择“不公开”。</small></label></div>
        <div class="modal-actions"><button type="button" class="button button-outline" @click="showProjectTimezoneModal = false">取消</button><button type="submit" class="button button-primary">保存设置</button></div>
      </form>
    </div>
  </div>
</template>
