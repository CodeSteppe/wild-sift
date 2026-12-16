import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue'
import { deleteImageRecords, updateImageRecord as updateStoredImageRecord } from '../db'
import { messageOf } from '../errorMessage'
import { makeImageRecord } from '../parsing'
import { isDetectionReviewed, isImageReviewed } from '../observationState'
import { bilingualSpeciesName, chineseSpeciesName, englishSpeciesName } from '../speciesNames'
import type { WorkspaceView, ProjectStats } from '../appTypes'
import type { Annotation, AnnotationCategory, Detection, DetectionAnnotation, ImageRecord, Project, SpeciesPrediction } from '../types'

const detectionCategoryNames: Record<Detection['category'], string> = {
  animal: '动物 / animal',
  person: '人员 / person',
  vehicle: '车辆 / vehicle',
}
const REVIEW_LIST_PAGE_SIZE = 20

interface ImportedImageSource {
  file: File
  path: string
  localFilePath?: string
  sha256: string
}

function normalizeImagePath(filePath: string): string {
  return filePath.replaceAll('\\', '/').toLowerCase()
}

async function sha256ArrayBuffer(data: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('当前运行环境不支持 SHA-256 指纹计算。')
  const digest = await subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function sha256File(file: File): Promise<string> {
  return sha256ArrayBuffer(await file.arrayBuffer())
}

async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const data = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(data).set(bytes)
  return sha256ArrayBuffer(data)
}

interface UseReviewWorkspaceOptions {
  currentProject: Ref<Project | null>
  records: Ref<ImageRecord[]>
  projectStats: Ref<ProjectStats>
  view: Ref<WorkspaceView>
  showProjectForm: Ref<boolean>
  persistImages: (images: ImageRecord[]) => Promise<boolean>
  notify: (message: string) => void
  showError: (message: string) => void
}

interface ImageMetadataDraft {
  siteId: string
  captureTime: string
  cameraId: string
}

export function useReviewWorkspace({
  currentProject,
  records,
  projectStats,
  view,
  showProjectForm,
  persistImages,
  notify,
  showError,
}: UseReviewWorkspaceOptions) {
  const localFiles = new Map<string, File>()
  const detectionDrafts = reactive(new Map<string, DetectionAnnotation>())
  const autoDetectionDraftKeys = new Set<string>()
  const reviewedAutoDetectionDraftKeys = new Set<string>()
  const imageMetadataDrafts = new Map<string, ImageMetadataDraft>()
  let skipDraftCaptureForImageId: string | null = null
  let previewRequest = 0
  const currentIndex = ref(0)
  const reviewMode = ref<'single' | 'list'>('single')
  const reviewListPage = ref(0)
  const reviewListPageSize = ref(REVIEW_LIST_PAGE_SIZE)
  const selectedReviewImageIds = ref<string[]>([])
  const query = ref('')
  const filterMode = ref('all')
  const cameraFilter = ref('')
  const siteFilter = ref('')
  const speciesFilter = ref('')
  const startDateFilter = ref('')
  const endDateFilter = ref('')
  const imageInput = ref<HTMLInputElement | null>(null)
  const directoryInput = ref<HTMLInputElement | null>(null)
  const reattachInput = ref<HTMLInputElement | null>(null)
  const imageCanvasElement = ref<HTMLDivElement | null>(null)
  const imageCanvasSize = ref({ width: 0, height: 0 })
  const fileVersion = ref(0)
  const currentFileUrl = ref('')
  const reviewThumbnailUrls = ref(new Map<string, string>())
  const currentImageAspectRatio = ref<number | null>(null)
  const speciesConfidenceThreshold = ref(0.65)
  const selectedSpeciesCandidate = ref<{
    recordId: string
    detection: Detection
    candidate: SpeciesPrediction
  } | null>(null)
  const selectedDetectionId = ref<string | null>(null)
  const detectorUrl = ref('http://127.0.0.1:8000')
  const detectorStatus = ref<{
    state: 'loading' | 'ready' | 'error'
    message: string
  }>({ state: 'loading', message: '正在启动本地推理服务…' })
  let detectorStatusTimer = 0
  const busy = ref(false)
  const detectionProgress = ref(0)
  const detectionTotal = ref(0)
  const detectionPaused = ref(false)
  const detectionCancelled = ref(false)
  const failedDetectionIds = ref<string[]>([])
  let imageCanvasResizeObserver: ResizeObserver | null = null

  const form = reactive({
    category: 'animal' as AnnotationCategory,
    taxonName: '',
    englishName: '',
    scientificName: '',
    count: 1 as number | undefined | '',
    individualId: '',
    notes: '',
    annotatedBy: '',
    siteId: '',
    captureTime: '',
    cameraId: '',
  })

  const reviewedRecords = computed(() => records.value.filter(isImageReviewed).length)
  const pendingRecords = computed(() => records.value.length - reviewedRecords.value)
  const cameras = computed(() => [...new Set(records.value.map((record) => record.cameraId).filter(Boolean))].sort() as string[])
  const speciesOptions = computed(() => [...new Set(records.value.flatMap((record) => [
    record.annotation?.taxonName,
    ...record.detections.map((detection) => detection.annotation?.taxonName),
    ...(record.manualObservations ?? []).map((item) => item.taxonName),
  ]).filter(Boolean))].sort() as string[])
  const searchText = computed(() => query.value.trim().toLowerCase())
  function detectionKey(record: ImageRecord, detection: Detection, index: number): string {
    return detection.id || `legacy:${record.id}:${index}`
  }
  function detectionDraftKey(record: ImageRecord, detection: Detection, index: number): string {
    return `${record.id}:${detectionKey(record, detection, index)}`
  }
  const selectedDetectionIndex = computed(() => {
    const record = currentRecord.value
    if (!record || !selectedDetectionId.value) return null
    const index = record.detections.findIndex(
      (detection, detectionIndex) => detectionKey(record, detection, detectionIndex) === selectedDetectionId.value,
    )
    return index >= 0 ? index : null
  })
  const selectedDetection = computed(() => {
    const index = selectedDetectionIndex.value
    return index === null ? null : currentRecord.value?.detections[index] ?? null
  })
  function matchesReviewFilters(record: ImageRecord, includeSiteFilter = true): boolean {
    if (filterMode.value === 'pending' && isImageReviewed(record)) return false
    if (filterMode.value === 'reviewed' && !isImageReviewed(record)) return false
    if (filterMode.value === 'empty' && !record.annotation?.isFalseTrigger) return false
    if (filterMode.value === 'detections' && record.detections.length === 0) return false
    if (filterMode.value === 'metadata' && record.captureTime && record.cameraId) return false
    if (cameraFilter.value && record.cameraId !== cameraFilter.value) return false
    if (includeSiteFilter && siteFilter.value && record.siteId !== siteFilter.value) return false
    const annotatedSpecies = [
      record.annotation?.taxonName,
      ...record.detections.map((detection) => detection.annotation?.taxonName),
      ...(record.manualObservations ?? []).map((item) => item.taxonName),
    ]
    if (speciesFilter.value && !annotatedSpecies.includes(speciesFilter.value)) return false
    if (startDateFilter.value && (record.captureTime || '').slice(0, 10) < startDateFilter.value) return false
    if (endDateFilter.value && (record.captureTime || '').slice(0, 10) > endDateFilter.value) return false
    const speciesLabels = record.detections.flatMap((detection) => [
      detection.speciesPrediction?.label,
      ...(detection.speciesCandidates ?? []).map((candidate) => candidate.label),
    ]).filter(Boolean).join(' ')
    const searchable = [
      record.fileName,
      record.filePath,
      record.cameraId,
      record.annotation?.taxonName,
      record.annotation?.englishName,
      record.annotation?.scientificName,
      ...record.detections.flatMap((detection) => [
        detection.annotation?.taxonName,
        detection.annotation?.englishName,
        detection.annotation?.scientificName,
      ]),
      ...(record.manualObservations ?? []).flatMap((item) => [item.taxonName, item.englishName, item.scientificName]),
      speciesLabels,
    ].filter(Boolean).join(' ').toLowerCase()
    return !searchText.value || searchable.includes(searchText.value)
  }
  const filteredRecords = computed(() => records.value.filter((record) => matchesReviewFilters(record)))
  const siteBindingTargets = computed(() => records.value.filter((record) => matchesReviewFilters(record, false)))
  const reviewListPageCount = computed(() => Math.max(1, Math.ceil(filteredRecords.value.length / reviewListPageSize.value)))
  const reviewListRecords = computed(() => {
    const page = Math.min(reviewListPage.value, reviewListPageCount.value - 1)
    const start = page * reviewListPageSize.value
    return filteredRecords.value.slice(start, start + reviewListPageSize.value)
  })
  const reviewThumbnailKey = computed(() => view.value === 'review' && reviewMode.value === 'list'
    ? `${fileVersion.value}:${reviewListRecords.value.map((record) => record.id).join('|')}`
    : '')
  const selectedReviewRecords = computed(() => filteredRecords.value.filter(
    (record) => selectedReviewImageIds.value.includes(record.id),
  ))
  const reviewListPageSelected = computed(() => reviewListRecords.value.length > 0
    && reviewListRecords.value.every((record) => selectedReviewImageIds.value.includes(record.id)))
  const currentRecord = computed(() => filteredRecords.value[currentIndex.value] ?? null)
  const speciesPredictions = computed(() => {
    const detection = selectedDetection.value
    if (
      form.category !== 'animal'
      || !detection?.speciesPrediction
      || detection.speciesPrediction.confidence < speciesConfidenceThreshold.value
    ) return []
    return [detection]
  })
  const speciesCandidatePredictions = computed(() => {
    const detection = selectedDetection.value
    if (form.category !== 'animal' || detection?.category !== 'animal') return []
    return (detection.speciesCandidates ?? []).map((candidate) => ({
        detection,
        candidate,
      }))
  })
  const visibleDetections = computed(() => {
    const detections = currentRecord.value?.detections ?? []
    if (form.category !== 'animal') return detections
    return detections.filter((detection, index) => {
      if (index === selectedDetectionIndex.value) return true
      if (detection.category !== 'animal') return true
      const confidence = speciesNetConfidence(detection)
      return confidence !== undefined && confidence >= speciesConfidenceThreshold.value
    })
  })
  const detectionOverlayWidth = computed(() => {
    const aspectRatio = currentImageAspectRatio.value
    const { width, height } = imageCanvasSize.value
    return aspectRatio && width > 0 && height > 0 ? Math.min(width, height * aspectRatio) : 100
  })
  const detectionOverlayHeight = computed(() => currentImageAspectRatio.value
    ? detectionOverlayWidth.value / currentImageAspectRatio.value
    : 100)

  function loadAnnotationForm(record: ImageRecord, detection?: Detection, detectionIndex = -1): void {
    const index = detection
      ? detectionIndex >= 0 ? detectionIndex : record.detections.indexOf(detection)
      : -1
    const draft = index >= 0 && detection
      ? detectionDrafts.get(detectionDraftKey(record, detection, index))
      : undefined
    const annotation = draft
      ?? detection?.annotation
      ?? (record.annotation?.isFalseTrigger ? undefined : record.annotation)
    const metadata = imageMetadataDrafts.get(record.id)
    form.category = annotation?.category || detection?.category || record.annotation?.category || 'animal'
    const hasAnimalAnnotation = annotation?.category === 'animal'
    form.taxonName = hasAnimalAnnotation ? annotation?.taxonName || '' : ''
    form.englishName = hasAnimalAnnotation ? annotation?.englishName || '' : ''
    form.scientificName = hasAnimalAnnotation ? annotation?.scientificName || '' : ''
    form.count = annotation?.count ?? 1
    form.individualId = annotation?.individualId || ''
    form.notes = annotation?.notes || ''
    form.annotatedBy = annotation?.annotatedBy || ''
    form.siteId = metadata?.siteId ?? record.siteId ?? ''
    form.captureTime = metadata?.captureTime ?? record.captureTime ?? ''
    form.cameraId = metadata?.cameraId ?? record.cameraId ?? ''
  }

  function hasUnsavedDetectionChanges(record: ImageRecord, detectionIndex: number): boolean {
    const detection = record.detections[detectionIndex]
    if (!detection) return false
    const annotation = detectionDrafts.get(detectionDraftKey(record, detection, detectionIndex))
      ?? detection.annotation
      ?? (record.annotation?.isFalseTrigger ? undefined : record.annotation)
    const category = annotation?.category ?? detection.category
    const isAnimal = form.category === 'animal'
    const isFalseTrigger = form.category === 'false-trigger'
    return form.category !== category
      || (isAnimal && (
        form.taxonName.trim() !== (annotation?.taxonName || '')
        || form.englishName.trim() !== (annotation?.englishName || '')
        || form.scientificName.trim() !== (annotation?.scientificName || '')
      ))
      || (!isFalseTrigger && (
        form.count !== (annotation?.count ?? 1)
        || form.individualId.trim() !== (annotation?.individualId || '')
      ))
      || form.notes.trim() !== (annotation?.notes || '')
      || form.annotatedBy.trim() !== (annotation?.annotatedBy || '')
  }

  function storeImageMetadataDraft(record: ImageRecord): void {
    const draft = {
      siteId: form.siteId,
      captureTime: form.captureTime,
      cameraId: form.cameraId.trim(),
    }
    if (
      draft.siteId === (record.siteId || '')
      && draft.captureTime === (record.captureTime || '')
      && draft.cameraId === (record.cameraId || '')
    ) {
      imageMetadataDrafts.delete(record.id)
    } else {
      imageMetadataDrafts.set(record.id, draft)
    }
  }

  function storeDetectionDraft(record: ImageRecord, detectionIndex: number, force = false): void {
    const detection = record.detections[detectionIndex]
    if (
      !detection
      || (!force && !hasUnsavedDetectionChanges(record, detectionIndex))
    ) return
    const key = detectionDraftKey(record, detection, detectionIndex)
    if (autoDetectionDraftKeys.has(key)) reviewedAutoDetectionDraftKeys.add(key)
    const isAnimal = form.category === 'animal'
    const isFalseTrigger = form.category === 'false-trigger'
    detectionDrafts.set(key, {
      verified: false,
      category: form.category,
      taxonName: isAnimal ? form.taxonName.trim() || undefined : undefined,
      englishName: isAnimal ? form.englishName.trim() || undefined : undefined,
      scientificName: isAnimal ? form.scientificName.trim() || undefined : undefined,
      count: !isFalseTrigger && typeof form.count === 'number' ? form.count : undefined,
      individualId: !isFalseTrigger ? form.individualId.trim() || undefined : undefined,
      notes: form.notes.trim() || undefined,
      annotatedBy: form.annotatedBy.trim() || '未填写',
      annotatedAt: new Date().toISOString(),
    })
  }

  function markAutoDetectionDraftReviewed(record: ImageRecord, detectionIndex: number): void {
    const detection = record.detections[detectionIndex]
    if (!detection) return
    const key = detectionDraftKey(record, detection, detectionIndex)
    if (autoDetectionDraftKeys.has(key)) reviewedAutoDetectionDraftKeys.add(key)
  }

  function clearDetectionDrafts(recordId: string): void {
    for (const key of detectionDrafts.keys()) {
      if (key.startsWith(`${recordId}:`)) {
        detectionDrafts.delete(key)
        autoDetectionDraftKeys.delete(key)
        reviewedAutoDetectionDraftKeys.delete(key)
      }
    }
  }

  function hasDetectionDrafts(record: ImageRecord): boolean {
    for (const key of detectionDrafts.keys()) {
      if (key.startsWith(`${record.id}:`)) return true
    }
    return false
  }

  function clearRecordDrafts(recordId: string): void {
    imageMetadataDrafts.delete(recordId)
    clearDetectionDrafts(recordId)
  }

  function activateDetection(index: number, record: ImageRecord): void {
    const detection = record.detections[index]
    if (!detection) return
    selectedDetectionId.value = detectionKey(record, detection, index)
    loadAnnotationForm(record, detection, index)
  }

  function activateCurrentRecord(record: ImageRecord | null): void {
    if (!record) {
      resetForm()
      return
    }
    const existingIndex = record.detections.findIndex(
      (detection, detectionIndex) => detectionKey(record, detection, detectionIndex) === selectedDetectionId.value,
    )
    if (!record.annotation?.isFalseTrigger && record.detections.length) {
      const index = existingIndex >= 0
        ? existingIndex
        : Math.max(record.detections.findIndex((detection) => !isDetectionReviewed(record, detection)), 0)
      activateDetection(index, record)
    } else {
      selectedDetectionId.value = null
      loadAnnotationForm(record)
    }
  }

  function selectDetection(index: number, record = currentRecord.value): void {
    const detection = record?.detections[index]
    if (!record || !detection) return
    markAutoDetectionDraftReviewed(record, index)
    const currentIndex = selectedDetectionIndex.value
    if (record.id === currentRecord.value?.id && currentIndex !== index) {
      if (currentIndex !== null) {
        storeDetectionDraft(record, currentIndex)
      } else if (
        hasUnsavedAnnotationChanges(record)
        && !window.confirm('整张影像的标注尚未保存，切换到检测目标会丢失该修改。继续切换吗？')
      ) return
      storeImageMetadataDraft(record)
    }
    activateDetection(index, record)
  }

  function hasUnsavedAnnotationChanges(record: ImageRecord): boolean {
    const baseline = record.annotation
    const isAnimal = form.category === 'animal'
    const isFalseTrigger = form.category === 'false-trigger'
    return form.category !== (baseline?.category ?? 'animal')
      || (isAnimal && (
        form.taxonName.trim() !== (baseline?.taxonName || '')
        || form.englishName.trim() !== (baseline?.englishName || '')
        || form.scientificName.trim() !== (baseline?.scientificName || '')
      ))
      || (!isFalseTrigger && (
        form.count !== (baseline?.count ?? 1)
        || form.individualId.trim() !== (baseline?.individualId || '')
      ))
      || form.notes.trim() !== (baseline?.notes || '')
      || form.annotatedBy.trim() !== (baseline?.annotatedBy || '')
  }

  function markImageFalseTrigger(): boolean {
    const record = currentRecord.value
    if (!record) return false
    const detectionIndex = selectedDetectionIndex.value
    const hasPendingTargetWork = hasDetectionDrafts(record)
      || Boolean(record.manualObservations?.length)
      || record.detections.some((detection) => detection.annotation?.verified)
      || (detectionIndex !== null && hasUnsavedDetectionChanges(record, detectionIndex))
    if (
      record.detections.length > 0
      && hasPendingTargetWork
      && !window.confirm('标记整张影像为假触发会覆盖并排除本张影像的所有目标标注和补充物种。是否继续？')
    ) return false
    if (detectionIndex !== null) storeDetectionDraft(record, detectionIndex)
    storeImageMetadataDraft(record)
    selectedSpeciesCandidate.value = null
    selectedDetectionId.value = null
    loadAnnotationForm(record)
    form.category = 'false-trigger'
    return true
  }

  watch(currentRecord, (record, previousRecord) => {
    if (previousRecord && record?.id !== previousRecord.id) {
      if (skipDraftCaptureForImageId === previousRecord.id) {
        skipDraftCaptureForImageId = null
      } else {
        const previousIndex = previousRecord.detections.findIndex(
          (detection, detectionIndex) => detectionKey(previousRecord, detection, detectionIndex) === selectedDetectionId.value,
        )
        if (previousIndex >= 0) storeDetectionDraft(previousRecord, previousIndex)
        storeImageMetadataDraft(previousRecord)
      }
    } else if (previousRecord && skipDraftCaptureForImageId === previousRecord.id) {
      skipDraftCaptureForImageId = null
    }
    const selection = selectedSpeciesCandidate.value
    if (selection && (
      selection.recordId !== record?.id
      || !record.detections.includes(selection.detection)
    )) {
      selectedSpeciesCandidate.value = null
    }
    activateCurrentRecord(record)
  }, { immediate: true })

  watch(
    () => [form.taxonName, form.englishName, form.scientificName],
    () => {
      const selection = selectedSpeciesCandidate.value
      if (!selection) return
      const candidate = selection.candidate
      if (
        form.taxonName.trim() !== (chineseSpeciesName(candidate) || '')
        || form.englishName.trim().toLowerCase() !== englishSpeciesName(candidate).toLowerCase()
        || form.scientificName.trim().toLowerCase() !== (candidate.scientificName || '').trim().toLowerCase()
      ) {
        selectedSpeciesCandidate.value = null
      }
    },
  )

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

  let reviewThumbnailRequest = 0
  watch(reviewThumbnailKey, () => {
    const request = ++reviewThumbnailRequest
    for (const url of reviewThumbnailUrls.value.values()) URL.revokeObjectURL(url)
    reviewThumbnailUrls.value = new Map()
    if (view.value !== 'review' || reviewMode.value !== 'list') return

    let failureReported = false
    for (const record of reviewListRecords.value) {
      void loadImageBlob(record).then((image) => {
        if (!image) return
        const url = URL.createObjectURL(image)
        if (request !== reviewThumbnailRequest) {
          URL.revokeObjectURL(url)
          return
        }
        const nextUrls = new Map(reviewThumbnailUrls.value)
        nextUrls.set(record.id, url)
        reviewThumbnailUrls.value = nextUrls
      }).catch((error: unknown) => {
        if (request !== reviewThumbnailRequest || failureReported) return
        failureReported = true
        showError(`无法读取列表影像「${record.fileName}」：${messageOf(error)}`)
      })
    }
  })

  watch([filterMode, query, cameraFilter, siteFilter, speciesFilter, startDateFilter, endDateFilter], () => {
    currentIndex.value = 0
    reviewListPage.value = 0
    selectedReviewImageIds.value = []
  })

  watch(filteredRecords, (visibleRecords) => {
    const pageCount = Math.max(1, Math.ceil(visibleRecords.length / reviewListPageSize.value))
    reviewListPage.value = Math.min(reviewListPage.value, pageCount - 1)
    const visibleIds = new Set(visibleRecords.map((record) => record.id))
    selectedReviewImageIds.value = selectedReviewImageIds.value.filter((id) => visibleIds.has(id))
  })

  watch(imageCanvasElement, (element) => {
    imageCanvasResizeObserver?.disconnect()
    if (element) imageCanvasResizeObserver?.observe(element)
  }, { flush: 'post' })

  onMounted(() => {
    imageCanvasResizeObserver = new ResizeObserver(() => updateImageCanvasSize())
    if (imageCanvasElement.value) imageCanvasResizeObserver.observe(imageCanvasElement.value)
    window.addEventListener('keydown', onKeydown)
  })

  onBeforeUnmount(() => {
    if (detectorStatusTimer) window.clearInterval(detectorStatusTimer)
    detectorStatusTimer = 0
    window.removeEventListener('keydown', onKeydown)
    imageCanvasResizeObserver?.disconnect()
    imageCanvasResizeObserver = null
    if (currentFileUrl.value) URL.revokeObjectURL(currentFileUrl.value)
    reviewThumbnailRequest += 1
    for (const url of reviewThumbnailUrls.value.values()) URL.revokeObjectURL(url)
    reviewThumbnailUrls.value.clear()
  })

  function resetForm(): void {
    selectedSpeciesCandidate.value = null
    selectedDetectionId.value = null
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

  function resetReviewState(): void {
    selectedSpeciesCandidate.value = null
    selectedDetectionId.value = null
    currentIndex.value = 0
    reviewMode.value = 'list'
    reviewListPage.value = 0
    selectedReviewImageIds.value = []
    filterMode.value = 'all'
    query.value = ''
    siteFilter.value = ''
    cameraFilter.value = ''
    speciesFilter.value = ''
    startDateFilter.value = ''
    endDateFilter.value = ''
    activateCurrentRecord(currentRecord.value)
  }

  function forgetImageSources(imageIds: string[]): void {
    const deletedIds = new Set(imageIds)
    if (currentRecord.value && deletedIds.has(currentRecord.value.id)) {
      skipDraftCaptureForImageId = currentRecord.value.id
    }
    for (const imageId of deletedIds) localFiles.delete(imageId)
    for (const imageId of deletedIds) clearRecordDrafts(imageId)
    failedDetectionIds.value = failedDetectionIds.value.filter((imageId) => !deletedIds.has(imageId))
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
    if (busy.value) {
      showError('推理队列运行期间不能导入或重新关联影像。')
      return
    }
    if (!currentProject.value || files.length === 0) return
    const projectId = currentProject.value.id
    const validFiles = files.filter((file) => /\.(jpe?g)$/i.test(file.name) || file.type === 'image/jpeg')
    if (!validFiles.length) {
      showError('没有找到 JPG/JPEG 影像。')
      return
    }
    const sources: ImportedImageSource[] = []
    for (const file of validFiles) {
      let sha256: string
      try {
        sha256 = await sha256File(file)
      } catch (error) {
        showError(`无法计算影像「${file.name}」的 SHA-256 指纹：${messageOf(error)}`)
        return
      }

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
        sha256,
      })
    }

    if (currentProject.value?.id !== projectId) {
      showError('影像处理期间项目已切换，未导入影像。')
      return
    }

    const selectedRecordId = currentRecord.value?.id
    const updates = new Map<string, ImageRecord>()
    const attachments = new Map<string, File>()
    const additions: ImageRecord[] = []
    const knownByHash = new Map<string, ImageRecord>()
    const knownByPath = new Map<string, ImageRecord>()
    const changedContentSources = new Map<string, ImportedImageSource>()
    const legacyHashCache = new Map<string, Promise<string | undefined>>()
    const unavailableLegacyIds = new Set<string>()
    for (const record of records.value) {
      if (record.sha256) knownByHash.set(record.sha256, record)
      knownByPath.set(normalizeImagePath(record.filePath), record)
    }

    function latestRecord(record: ImageRecord): ImageRecord {
      return updates.get(record.id) ?? record
    }

    function setRecordHash(record: ImageRecord, sha256: string): ImageRecord {
      const current = latestRecord(record)
      if (current.sha256 === sha256) return current
      const updated = { ...current, sha256 }
      updates.set(record.id, updated)
      knownByHash.set(sha256, updated)
      return updated
    }

    async function getLegacyHash(record: ImageRecord): Promise<string | undefined> {
      const current = latestRecord(record)
      if (current.sha256) return current.sha256
      let pending = legacyHashCache.get(record.id)
      if (!pending) {
        pending = (async () => {
          const file = localFiles.get(record.id)
          if (file) return sha256File(file)
          if (!current.localFilePath || !window.wildSiftDesktop) return undefined
          return sha256Bytes(await window.wildSiftDesktop.readImage(current.localFilePath))
        })()
        legacyHashCache.set(record.id, pending)
      }
      try {
        return await pending
      } catch {
        unavailableLegacyIds.add(record.id)
        return undefined
      }
    }

    let reattached = 0
    function attachSource(record: ImageRecord, source: ImportedImageSource): void {
      const current = latestRecord(record)
      const updated: ImageRecord = {
        ...current,
        sha256: current.sha256 ?? source.sha256,
        ...(source.localFilePath ? { localFilePath: source.localFilePath } : {}),
      }
      if (updated.sha256 !== current.sha256 || updated.localFilePath !== current.localFilePath) {
        updates.set(record.id, updated)
      }
      knownByHash.set(source.sha256, updates.get(record.id) ?? updated)
      attachments.set(record.id, source.file)
      reattached += 1
    }

    function addSource(source: ImportedImageSource): void {
      const record = makeImageRecord(source.file.name, projectId, source.path)
      record.sha256 = source.sha256
      if (source.localFilePath) record.localFilePath = source.localFilePath
      additions.push(record)
      knownByHash.set(source.sha256, record)
      knownByPath.set(normalizeImagePath(source.path), record)
      attachments.set(record.id, source.file)
    }

    for (const source of sources) {
      const identical = knownByHash.get(source.sha256)
      if (identical) {
        attachSource(identical, source)
        continue
      }
      if (changedContentSources.has(source.sha256)) continue

      const sourcePath = normalizeImagePath(source.path)
      const pathMatch = knownByPath.get(sourcePath)
      if (pathMatch) {
        let old = latestRecord(pathMatch)
        let oldHash = old.sha256
        if (!oldHash) {
          oldHash = await getLegacyHash(old)
          if (oldHash) old = setRecordHash(old, oldHash)
        }
        if (!oldHash) {
          old = setRecordHash(old, source.sha256)
          attachSource(old, source)
        } else if (oldHash === source.sha256) {
          attachSource(old, source)
        } else {
          changedContentSources.set(source.sha256, source)
        }
        continue
      }

      const legacyCandidates = records.value.filter((record) => {
        const current = latestRecord(record)
        return !current.sha256
          && current.fileName.toLowerCase() === source.file.name.toLowerCase()
          && normalizeImagePath(current.filePath) !== sourcePath
      })
      let contentMatch: ImageRecord | undefined
      for (const candidate of legacyCandidates) {
        const legacyHash = await getLegacyHash(candidate)
        if (!legacyHash) {
          unavailableLegacyIds.add(candidate.id)
          continue
        }
        const updatedCandidate = setRecordHash(candidate, legacyHash)
        if (legacyHash === source.sha256) {
          contentMatch = updatedCandidate
          break
        }
      }
      if (contentMatch) {
        attachSource(contentMatch, source)
      } else {
        addSource(source)
      }
    }

    let skippedChangedContent = 0
    if (changedContentSources.size) {
      const shouldImportChangedContent = window.confirm(
        `发现 ${changedContentSources.size} 张影像与已有记录路径相同，但文件内容不同。是否作为新影像导入？旧记录及其标注会保留。`,
      )
      if (shouldImportChangedContent) {
        for (const source of changedContentSources.values()) {
          const identical = knownByHash.get(source.sha256)
          if (identical) attachSource(identical, source)
          else addSource(source)
        }
      } else {
        skippedChangedContent = changedContentSources.size
      }
    }

    if (currentProject.value?.id !== projectId) {
      showError('影像处理期间项目已切换，未导入影像。')
      return
    }

    const currentRecordsById = new Map(records.value.map((record) => [record.id, record]))
    const updatedRecords = [...updates.entries()].flatMap(([imageId, staged]) => {
      const current = currentRecordsById.get(imageId)
      if (!current) return []
      return [{
        ...current,
        sha256: staged.sha256 ?? current.sha256,
        localFilePath: staged.localFilePath ?? current.localFilePath,
      }]
    })
    if (additions.length || updatedRecords.length) {
      if (!await persistImages([...updatedRecords, ...additions])) return
      if (currentProject.value?.id !== projectId) {
        showError('影像已保存到开始导入时的项目，但项目已切换；重新打开原项目即可查看。')
        return
      }
      const updatedById = new Map([...updatedRecords, ...additions].map((record) => [record.id, record]))
      records.value = [...records.value.map((record) => updatedById.get(record.id) ?? record), ...additions]
        .sort((a, b) => (a.captureTime || '').localeCompare(b.captureTime || ''))
      projectStats.value[projectId] = { images: records.value.length, reviewed: reviewedRecords.value }
    }
    for (const [imageId, file] of attachments) {
      if (records.value.some((record) => record.id === imageId)) localFiles.set(imageId, file)
    }
    fileVersion.value += 1

    const selectedIndex = reattached && selectedRecordId
      ? filteredRecords.value.findIndex((record) => record.id === selectedRecordId)
      : -1
    currentIndex.value = selectedIndex >= 0 ? selectedIndex : 0
    view.value = 'review'
    reviewMode.value = 'list'
    const persistenceNote = window.wildSiftDesktop
      ? '应用只保存本机路径，原图仍在原位置。'
      : '原图不会上传或写入数据库。'
    let summary = reattached
      ? additions.length
        ? `已按内容指纹重新关联 ${reattached} 张影像，并新增 ${additions.length} 张`
        : `已按内容指纹重新关联 ${reattached} 张影像，可恢复预览`
      : additions.length
        ? `${additions.length} 张影像已载入`
        : '没有新增影像'
    if (skippedChangedContent) {
      summary += `；已跳过 ${skippedChangedContent} 张内容变化的影像，旧记录和标注保留`
    }
    if (unavailableLegacyIds.size) {
      summary += `；${unavailableLegacyIds.size} 条旧记录无法读取原图补算指纹，未能确认部分跨路径重复`
    }
    notify(`${summary}；${persistenceNote}`)
  }

  async function reattachCurrentImage(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    if (busy.value) {
      showError('推理队列运行期间不能重新关联影像。')
      input.value = ''
      return
    }
    const record = currentRecord.value
    if (!record) {
      input.value = ''
      return
    }
    if (!/\.(?:jpe?g)$/i.test(file.name) && file.type !== 'image/jpeg') {
      showError('请选择 JPG/JPEG 影像。')
      input.value = ''
      return
    }

    try {
      const sha256 = await sha256File(file)
      let localFilePath: string | undefined
      if (window.wildSiftDesktop) {
        localFilePath = window.wildSiftDesktop.getPathForFile(file)
        if (!localFilePath) throw new Error(`无法读取影像「${file.name}」的本机路径。`)
      }
      if (
        record.sha256
        && record.sha256 !== sha256
        && !window.confirm('所选文件的内容与当前影像记录不同。继续关联会保留原有标注并更新指纹，是否继续？')
      ) return
      const updated: ImageRecord = {
        ...record,
        fileName: file.name,
        filePath: file.webkitRelativePath || file.name,
        sha256,
        localFilePath,
      }
      if (!await persistImages([updated])) return
      localFiles.set(record.id, file)
      records.value = records.value.map((item) => item.id === record.id ? updated : item)
      fileVersion.value += 1
      notify(`已将「${file.name}」重新关联到现有影像记录；原有标注和检测结果已保留，SHA-256 指纹已更新。`)
    } catch (error) {
      showError(`重新关联影像失败：${messageOf(error)}`)
    } finally {
      input.value = ''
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
    const detectionIndex = selectedDetectionIndex.value
    if (detectionIndex === null && form.category === 'false-trigger' && record.manualObservations?.length
      && !window.confirm('标记整张影像为假触发将删除所有补充物种记录。是否继续？')) return
    const count = typeof form.count === 'number' ? form.count : undefined
    if (
      form.category !== 'false-trigger'
      && count !== undefined
      && (!Number.isInteger(count) || count < 1)
    ) {
      showError('数量须为空或大于等于 1 的整数。')
      return
    }
    if (detectionIndex !== null) {
      markAutoDetectionDraftReviewed(record, detectionIndex)
      storeDetectionDraft(record, detectionIndex, true)
    }
    storeImageMetadataDraft(record)
    const invalidDraftIndex = record.detections.findIndex((detection, index) => {
      const count = detectionDrafts.get(detectionDraftKey(record, detection, index))?.count
      return count !== undefined && (!Number.isInteger(count) || count < 1)
    })
    if (invalidDraftIndex >= 0) {
      showError(`目标 ${invalidDraftIndex + 1} 的数量须为空或大于等于 1 的整数。`)
      activateDetection(invalidDraftIndex, record)
      return
    }
    const previousIndex = currentIndex.value
    const nextRecordId = filteredRecords.value[previousIndex + 1]?.id
    const metadata = imageMetadataDrafts.get(record.id) ?? {
      siteId: form.siteId,
      captureTime: form.captureTime,
      cameraId: form.cameraId.trim(),
    }
    const sharedFields = {
      captureTime: metadata.captureTime || undefined,
      cameraId: metadata.cameraId.trim() || undefined,
      siteId: metadata.siteId || undefined,
    }
    const annotatedAt = new Date().toISOString()
    const commonAnnotationFields = {
      verified: true,
      taxonName: form.category === 'animal' ? form.taxonName.trim() || undefined : undefined,
      englishName: form.category === 'animal' ? form.englishName.trim() || undefined : undefined,
      scientificName: form.category === 'animal' ? form.scientificName.trim() || undefined : undefined,
      count: form.category !== 'false-trigger' ? count : undefined,
      individualId: form.category !== 'false-trigger' ? form.individualId.trim() || undefined : undefined,
      notes: form.notes.trim() || undefined,
      annotatedBy: form.annotatedBy.trim() || '未填写',
      annotatedAt,
    }
    const updated = await persistImageUpdate(record.id, (latest) => {
      if (detectionIndex !== null) {
        const detections = latest.detections.map((detection, index) => {
          const draftKey = detectionDraftKey(latest, detection, index)
          const draft = detectionDrafts.get(draftKey)
          const shouldCommitDraft = draft
            && (!autoDetectionDraftKeys.has(draftKey) || reviewedAutoDetectionDraftKeys.has(draftKey))
          if (draft && shouldCommitDraft) {
            return {
              ...detection,
              id: detection.id ?? crypto.randomUUID(),
              annotation: { ...draft, verified: true },
            }
          }
          return latest.annotation?.isFalseTrigger && detection.annotation
            ? { ...detection, annotation: undefined }
            : detection
        })
        const nextRecord: ImageRecord = {
          ...latest,
          ...sharedFields,
          annotation: latest.annotation?.isFalseTrigger ? null : latest.annotation,
          detections,
        }
        return { ...nextRecord, status: isImageReviewed(nextRecord) ? 'reviewed' : 'detected' }
      }

      const annotation: Annotation = {
        ...commonAnnotationFields,
        isFalseTrigger: form.category === 'false-trigger',
        category: form.category,
      }
      const detections = latest.annotation?.isFalseTrigger && !annotation.isFalseTrigger
        ? latest.detections.map((detection) => detection.annotation
            ? { ...detection, annotation: undefined }
            : detection)
        : latest.detections
      return {
        ...latest,
        ...sharedFields,
        annotation,
        detections,
        manualObservations: annotation.isFalseTrigger ? [] : latest.manualObservations,
        status: 'reviewed',
      }
    })
    if (!updated) return
    skipDraftCaptureForImageId = record.id
    records.value = records.value.map((item) => item.id === record.id ? updated : item)
    imageMetadataDrafts.delete(record.id)
    if (detectionIndex === null || form.category === 'false-trigger') {
      clearDetectionDrafts(record.id)
    } else {
      updated.detections.forEach((detection, index) => {
        if (!detection.annotation?.verified) return
        const key = detectionDraftKey(updated, detection, index)
        detectionDrafts.delete(key)
        autoDetectionDraftKeys.delete(key)
        reviewedAutoDetectionDraftKeys.delete(key)
      })
    }
    if (currentProject.value) {
      projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
    }
    if (detectionIndex === null && form.category === 'false-trigger') {
      selectedDetectionId.value = null
    }
    if (moveNext) {
      const nextIndex = nextRecordId ? filteredRecords.value.findIndex((item) => item.id === nextRecordId) : -1
      currentIndex.value = nextIndex >= 0 ? nextIndex : Math.min(previousIndex, filteredRecords.value.length - 1)
    } else notify('本张影像的标注已保存在本地。')
  }

  async function bindSiteToAll(): Promise<void> {
    if (busy.value) {
      showError('推理队列运行期间不能批量修改位点。')
      return
    }
    if (!siteFilter.value) {
      showError('请先在位点筛选器中选择目标位点。')
      return
    }
    const selected = siteBindingTargets.value
    if (!selected.length) {
      notify('当前其他筛选条件下没有可绑定位点的影像。')
      return
    }
    if (!window.confirm(`将位点「${siteFilter.value}」应用到 ${selected.length} 张影像？已有位点关联也会更新。`)) return
    const updated = selected.map((record) => ({ ...record, siteId: siteFilter.value }))
    if (!await persistImages(updated)) return
    records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
    notify(`已为 ${updated.length} 张筛选影像绑定位点。`)
  }

  async function batchMarkFalseTrigger(): Promise<void> {
    if (busy.value) {
      showError('推理队列运行期间不能批量修改标注。')
      return
    }
    const targets = selectedReviewRecords.value
    if (!targets.length || !window.confirm(`将所选 ${targets.length} 张影像标记为假触发并审核？已有目标标注和补充物种将被清除。`)) return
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
      detections: record.detections.map(({ annotation: _annotation, ...detection }) => detection),
      manualObservations: [],
      status: 'reviewed' as const,
    }))
    if (!await persistImages(updated)) return
    for (const record of targets) clearDetectionDrafts(record.id)
    records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
    if (currentProject.value) {
      projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
    }
    notify(`已将 ${updated.length} 张影像标记为假触发。`)
  }

  async function batchClearAnnotations(): Promise<void> {
    if (busy.value) {
      showError('推理队列运行期间不能批量修改标注。')
      return
    }
    const targets = selectedReviewRecords.value.filter((record) =>
      record.annotation || record.manualObservations?.length || record.detections.some((detection) => detection.annotation),
    )
    if (!targets.length || !window.confirm(`清除所选 ${targets.length} 张影像的标注？此操作无法撤销。`)) return
    const updated = targets.map((record) => ({
      ...record,
      annotation: null,
      manualObservations: [],
      detections: record.detections.map(({ annotation: _annotation, ...detection }) => detection),
      status: record.detections.length ? 'detected' as const : 'unprocessed' as const,
    }))
    if (!await persistImages(updated)) return
    for (const record of targets) clearRecordDrafts(record.id)
    records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
    if (currentProject.value) {
      projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
    }
    notify(`已清除 ${updated.length} 张影像的标注。`)
  }

  async function batchEditNotes(): Promise<void> {
    if (busy.value) {
      showError('推理队列运行期间不能批量修改标注。')
      return
    }
    const targets = selectedReviewRecords.value.filter((record) =>
      record.annotation || record.manualObservations?.length || record.detections.some((detection) => detection.annotation),
    )
    if (!targets.length) return
    const notes = window.prompt(`为所选 ${targets.length} 张影像设置备注：`, '')
    if (notes === null) return
    const updated = targets.map((record) => ({
      ...record,
      annotation: record.annotation
        ? { ...record.annotation, notes: notes.trim() || undefined }
        : null,
      detections: record.detections.map((detection) => detection.annotation
        ? { ...detection, annotation: { ...detection.annotation, notes: notes.trim() || undefined } }
        : detection),
      manualObservations: record.manualObservations?.map((item) => ({ ...item, notes: notes.trim() || undefined })),
    }))
    if (!await persistImages(updated)) return
    records.value = records.value.map((record) => updated.find((item) => item.id === record.id) || record)
    notify(`已更新 ${updated.length} 条影像的备注。`)
  }

  function detectionBoxIoU(a: Detection['bbox'], b: Detection['bbox']): number {
    const intersectionWidth = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
    const intersectionHeight = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
    const intersection = intersectionWidth * intersectionHeight
    const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1])
    const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
    const union = areaA + areaB - intersection
    return union > 0 ? intersection / union : 0
  }

  function matchDetectionBoxes(
    oldDetections: Detection[],
    newDetections: Detection[],
  ): Map<number, number> {
    const matches = new Map<number, number>()
    if (oldDetections.length === 1 && newDetections.length === 1) {
      matches.set(0, 0)
      return matches
    }

    const candidates: { newIndex: number; oldIndex: number; iou: number }[] = []
    newDetections.forEach((newDetection, newIndex) => {
      oldDetections.forEach((oldDetection, oldIndex) => {
        candidates.push({
          newIndex,
          oldIndex,
          iou: detectionBoxIoU(oldDetection.bbox, newDetection.bbox),
        })
      })
    })

    candidates.sort((a, b) =>
      b.iou - a.iou
      || a.newIndex - b.newIndex
      || a.oldIndex - b.oldIndex,
    )
    const usedNew = new Set<number>()
    const usedOld = new Set<number>()
    for (const candidate of candidates) {
      if (candidate.iou < 0.1) break
      if (usedNew.has(candidate.newIndex) || usedOld.has(candidate.oldIndex)) continue
      usedNew.add(candidate.newIndex)
      usedOld.add(candidate.oldIndex)
      matches.set(candidate.newIndex, candidate.oldIndex)
    }
    return matches
  }

  async function runDetection(targets: ImageRecord[] = currentRecord.value ? [currentRecord.value] : []): Promise<void> {
    if (!targets.length) return
    if (window.wildSiftDesktop && detectorStatus.value.state === 'loading') {
      showError('SpeciesNet 模型正在加载，请稍候再运行检测。')
      return
    }
    if (window.wildSiftDesktop && detectorStatus.value.state === 'error') {
      showError(detectorStatus.value.message)
      return
    }
    if (busy.value) {
      showError('当前推理任务尚未结束。')
      return
    }
    const activeRecord = currentRecord.value
    if (activeRecord && targets.some((record) => record.id === activeRecord.id)) {
      storeImageMetadataDraft(activeRecord)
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
        const detections = result.detections.filter((item) => {
          if (item.category !== 'animal') return true
          if (item.speciesCandidates?.length) return true
          const confidence = speciesNetConfidence(item)
          return confidence !== undefined
            && Number.isFinite(confidence)
            && confidence >= speciesConfidenceThreshold.value
        }).map((detection) => ({ ...detection, id: crypto.randomUUID() }))
        const updated = await persistImageUpdate(record.id, (latest) => {
          const matches = matchDetectionBoxes(latest.detections, detections)
          const nextRecord = {
            ...latest,
            annotation: latest.annotation,
            detections: detections.map((detection, newIndex) => {
              const oldIndex = matches.get(newIndex)
              const oldDetection = oldIndex === undefined ? undefined : latest.detections[oldIndex]
              return {
                ...detection,
                id: oldDetection?.id ?? detection.id,
                annotation: oldDetection?.annotation,
              }
            }),
          }
          return {
            ...nextRecord,
            status: isImageReviewed(nextRecord) ? 'reviewed' : 'detected',
          }
        })
        if (!updated) {
          failedDetectionIds.value.push(record.id)
          detectionProgress.value += 1
          continue
        }
        const oldDetections = record.detections
        const oldDrafts = new Map<number, DetectionAnnotation>()
        const oldAutoDrafts = new Set<number>()
        const oldReviewedAutoDrafts = new Set<number>()
        oldDetections.forEach((detection, oldIndex) => {
          const key = detectionDraftKey(record, detection, oldIndex)
          const draft = detectionDrafts.get(key)
          if (draft) oldDrafts.set(oldIndex, draft)
          if (autoDetectionDraftKeys.has(key)) oldAutoDrafts.add(oldIndex)
          if (reviewedAutoDetectionDraftKeys.has(key)) oldReviewedAutoDrafts.add(oldIndex)
        })
        clearDetectionDrafts(record.id)
        const matches = matchDetectionBoxes(oldDetections, updated.detections)
        matches.forEach((oldIndex, newIndex) => {
          const draft = oldDrafts.get(oldIndex)
          if (!draft) return
          const detection = updated.detections[newIndex]
          if (!detection) return
          const draftKey = detectionDraftKey(updated, detection, newIndex)
          detectionDrafts.set(draftKey, draft)
          if (oldAutoDrafts.has(oldIndex)) autoDetectionDraftKeys.add(draftKey)
          if (oldReviewedAutoDrafts.has(oldIndex)) reviewedAutoDetectionDraftKeys.add(draftKey)
        })
        const draftTimestamp = new Date().toISOString()
        detections.forEach((detection, detectionIndex) => {
          const matchedDetection = updated.detections[detectionIndex]
          if (matchedDetection?.annotation?.verified) return
          if (updated.annotation?.verified && !updated.annotation.isFalseTrigger) return
          const prediction = detection.speciesPrediction
          const confidence = speciesNetConfidence(detection)
          if (
            detection.category !== 'animal'
            || !prediction
            || confidence === undefined
            || confidence <= speciesConfidenceThreshold.value
          ) return
          const draftKey = detectionDraftKey(updated, detection, detectionIndex)
          detectionDrafts.set(draftKey, {
            verified: false,
            category: 'animal',
            taxonName: chineseSpeciesName(prediction) || undefined,
            englishName: englishSpeciesName(prediction) || undefined,
            scientificName: prediction.scientificName?.trim() || undefined,
            annotatedBy: '',
            annotatedAt: draftTimestamp,
          })
          autoDetectionDraftKeys.add(draftKey)
        })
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

  function applySpeciesSuggestion(detection: Detection, candidate?: SpeciesPrediction): void {
    const activeDetection = selectedDetection.value
    const matchesActiveDetection = activeDetection === detection
      || Boolean(activeDetection?.id && detection.id && activeDetection.id === detection.id)
    if (!matchesActiveDetection) {
      showError('请先选中对应检测目标，再填入物种建议。')
      return
    }
    const suggestion = candidate ?? detection.speciesPrediction
    if (!suggestion) return
    const chineseName = chineseSpeciesName(suggestion)
    form.category = 'animal'
    form.taxonName = chineseName || ''
    form.englishName = englishSpeciesName(suggestion)
    form.scientificName = suggestion.scientificName || ''
    const recordId = currentRecord.value?.id
    selectedSpeciesCandidate.value = candidate && recordId
      ? { recordId, detection, candidate }
      : null
    notify(chineseName
      ? '已填入中文俗名、英文俗名和学名；请人工核验后再保存。'
      : '已填入英文俗名和学名；本地词表暂无中文名，请手动补充。')
  }

  function detectionDisplayCategory(detection: Detection): DetectionAnnotation['category'] {
    const record = currentRecord.value
    const index = record?.detections.indexOf(detection) ?? -1
    const isSelected = index >= 0 && index === selectedDetectionIndex.value
    const annotation = detection.annotation
      ?? (record?.annotation?.verified && !record.annotation.isFalseTrigger ? record.annotation : undefined)
    return isSelected ? form.category : annotation?.category ?? detection.category
  }

  function detectionLabel(detection: Detection): string {
    const category = detectionDisplayCategory(detection)
    if (category === 'false-trigger') return '误检'
    if (category !== 'animal') return detectionCategoryNames[category]
    const record = currentRecord.value
    const index = record?.detections.indexOf(detection) ?? -1
    const isSelected = index >= 0 && index === selectedDetectionIndex.value
    const annotation = detection.annotation
      ?? (record?.annotation?.verified && !record.annotation.isFalseTrigger ? record.annotation : undefined)
    const annotationNames = isSelected
      ? [form.taxonName.trim(), form.englishName.trim()].filter(Boolean)
      : [annotation?.taxonName, annotation?.englishName].filter(Boolean)
    if (annotationNames.length) return annotationNames.join(' / ')

    const speciesPrediction = detection.speciesPrediction
    return speciesPrediction && speciesPrediction.confidence >= speciesConfidenceThreshold.value
      ? bilingualSpeciesName(speciesPrediction)
      : detectionCategoryNames.animal
  }

  function detectionReviewLabel(record: ImageRecord, detection: Detection): string {
    const index = record.detections.indexOf(detection)
    const draft = index >= 0 ? detectionDrafts.get(detectionDraftKey(record, detection, index)) : undefined
    const annotation = draft
      ?? detection.annotation
      ?? (record.annotation?.verified && !record.annotation.isFalseTrigger ? record.annotation : undefined)
    const category = detectionReviewCategory(record, detection)
    if (category === 'false-trigger') return '误检'
    if (category !== 'animal') return detectionCategoryNames[category]
    return annotation?.taxonName
      || annotation?.englishName
      || annotation?.scientificName
      || (detection.speciesPrediction ? bilingualSpeciesName(detection.speciesPrediction) : '')
      || detectionCategoryNames[category]
  }

  function detectionReviewCategory(record: ImageRecord, detection: Detection): DetectionAnnotation['category'] {
    const index = record.detections.indexOf(detection)
    if (
      index >= 0
      && record.id === currentRecord.value?.id
      && index === selectedDetectionIndex.value
    ) return form.category
    const draft = index >= 0 ? detectionDrafts.get(detectionDraftKey(record, detection, index)) : undefined
    const annotation = draft
      ?? detection.annotation
      ?? (record.annotation?.verified && !record.annotation.isFalseTrigger ? record.annotation : undefined)
    return annotation?.category
      ? annotation.category
      : detection.category
  }

  function detectionReviewStatus(record: ImageRecord, detection: Detection): string {
    if (record.annotation?.isFalseTrigger) return '影像已标为空拍'
    const index = record.detections.indexOf(detection)
    if (index >= 0) {
      const key = detectionDraftKey(record, detection, index)
      if (index === selectedDetectionIndex.value && hasUnsavedDetectionChanges(record, index)) return '未保存'
      if (detectionDrafts.has(key)) {
        return autoDetectionDraftKeys.has(key) && !reviewedAutoDetectionDraftKeys.has(key)
          ? '待人工审核'
          : '未保存'
      }
    }
    if (index === selectedDetectionIndex.value && hasUnsavedDetectionChanges(record, index)) return '未保存'
    if (detection.annotation?.verified && detection.annotation.category === 'false-trigger') return '已标记误检'
    if (detection.annotation?.verified) return '已独立标注'
    if (record.annotation?.verified) return '继承影像级标注'
    return '待标注'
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

  function selectedSpeciesConfidence(detection: Detection): number | undefined {
    const selection = selectedSpeciesCandidate.value
    if (
      !selection
      || selection.recordId !== currentRecord.value?.id
      || selection.detection !== detection
    ) {
      return undefined
    }
    return selection.candidate.confidence
  }

  function detectionOverlayLabel(detection: Detection): string {
    const label = detectionLabel(detection)
    const category = detectionDisplayCategory(detection)
    const confidence = category === detection.category
      ? category === 'animal'
        ? selectedSpeciesConfidence(detection) ?? speciesNetConfidence(detection)
        : detectorConfidence(detection)
      : undefined
    const targetIndex = currentRecord.value?.detections.indexOf(detection) ?? -1
    const targetLabel = currentRecord.value?.detections.length > 1 && targetIndex >= 0
      ? `目标${targetIndex + 1} · `
      : ''
    const labelWithConfidence = confidence === undefined ? label : `${label} ${confidencePercent(confidence)}`
    return `${targetLabel}${labelWithConfidence}`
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
    resetReviewState()
    const index = filteredRecords.value.findIndex((record) => record.id === recordId)
    if (index < 0) return
    currentIndex.value = index
    reviewMode.value = 'single'
    view.value = 'review'
  }

  function openReviewImage(recordId: string): void {
    goToRecord(recordId)
  }

  function toggleReviewImageSelection(imageId: string): void {
    if (busy.value) return
    selectedReviewImageIds.value = selectedReviewImageIds.value.includes(imageId)
      ? selectedReviewImageIds.value.filter((id) => id !== imageId)
      : [...selectedReviewImageIds.value, imageId]
  }

  function toggleReviewListPageSelection(): void {
    if (busy.value) return
    const pageIds = reviewListRecords.value.map((record) => record.id)
    if (reviewListPageSelected.value) {
      const currentPageIds = new Set(pageIds)
      selectedReviewImageIds.value = selectedReviewImageIds.value.filter((id) => !currentPageIds.has(id))
      return
    }
    selectedReviewImageIds.value = [...new Set([...selectedReviewImageIds.value, ...pageIds])]
  }

  function setReviewListPage(page: number): void {
    if (!Number.isSafeInteger(page)) return
    reviewListPage.value = Math.max(0, Math.min(page, reviewListPageCount.value - 1))
  }

  function setReviewListPageSize(pageSize: number): void {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize === reviewListPageSize.value) return
    reviewListPageSize.value = pageSize
    reviewListPage.value = 0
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
    if (busy.value || view.value !== 'review' || showProjectForm.value || isEditingTarget(event.target)) return
    if (event.code === 'Space') {
      event.preventDefault()
      void saveAnnotation(true)
    } else if (event.key.toLowerCase() === 'd') {
      if (markImageFalseTrigger()) void saveAnnotation(true)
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
    return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'SUMMARY'].includes(target.tagName))
  }

  async function removeImageRecords(imageIds: string[]): Promise<boolean> {
    const project = currentProject.value
    const deletedIds = [...new Set(imageIds)].filter((id) => records.value.some((record) => record.id === id))
    if (!project || !deletedIds.length) return false
    const currentRecordId = currentRecord.value?.id
    const previousIndex = currentIndex.value

    try {
      await deleteImageRecords(deletedIds)
    } catch (error) {
      showError(`删除影像记录失败：${messageOf(error)}`)
      return false
    }

    forgetImageSources(deletedIds)
    const deletedIdSet = new Set(deletedIds)
    records.value = records.value.filter((record) => !deletedIdSet.has(record.id))
    selectedReviewImageIds.value = selectedReviewImageIds.value.filter((id) => !deletedIdSet.has(id))
    const nextIndex = currentRecordId
      ? filteredRecords.value.findIndex((record) => record.id === currentRecordId)
      : -1
    currentIndex.value = nextIndex >= 0
      ? nextIndex
      : Math.max(0, Math.min(previousIndex, filteredRecords.value.length - 1))
    reviewListPage.value = Math.min(reviewListPage.value, reviewListPageCount.value - 1)
    projectStats.value[project.id] = { images: records.value.length, reviewed: reviewedRecords.value }
    return true
  }

  async function deleteSelectedImages(): Promise<void> {
    if (busy.value) {
      showError('推理队列运行期间不能删除影像。')
      return
    }
    const targets = selectedReviewRecords.value
    if (!targets.length || !window.confirm(`删除所选 ${targets.length} 张影像的本地记录、检测结果和标注吗？原始影像文件不会被删除。`)) return
    if (await removeImageRecords(targets.map((record) => record.id))) {
      notify(`已删除 ${targets.length} 张影像记录；原始影像文件未删除。`)
    }
  }

  async function deleteCurrentImage(): Promise<void> {
    const record = currentRecord.value
    if (!record) return
    if (busy.value) {
      showError('推理任务运行期间不能删除影像。')
      return
    }
    if (!window.confirm(`确定删除「${record.fileName}」的本地记录、检测结果和标注吗？原始影像文件不会被删除。`)) return
    if (await removeImageRecords([record.id])) {
      notify('影像记录及其检测结果和标注已删除；原始影像文件未删除。')
    }
  }

  function confidencePercent(value: number): string {
    return `${Math.round(value * 100)}%`
  }

  async function persistImageUpdate(
    imageId: string,
    update: (record: ImageRecord) => ImageRecord,
  ): Promise<ImageRecord | undefined> {
    try {
      const updated = await updateStoredImageRecord(imageId, update)
      if (!updated) showError('本地影像记录已不存在，无法保存。')
      return updated
    } catch (error) {
      showError(`本地影像元数据保存失败：${messageOf(error)}`)
      return undefined
    }
  }

  async function checkDesktopDetectorUrl(): Promise<void> {
    if (!window.wildSiftDesktop) return
    try {
      detectorUrl.value = await window.wildSiftDesktop.getDetectorUrl()
      detectorStatus.value = await window.wildSiftDesktop.getDetectorStatus()
      if (detectorStatusTimer) window.clearInterval(detectorStatusTimer)
      detectorStatusTimer = window.setInterval(async () => {
        if (!window.wildSiftDesktop) return
        try {
          const status = await window.wildSiftDesktop.getDetectorStatus()
          if (
            status.state !== detectorStatus.value.state
            || status.message !== detectorStatus.value.message
          ) {
            detectorStatus.value = status
          }
          if (status.state !== 'loading') {
            window.clearInterval(detectorStatusTimer)
            detectorStatusTimer = 0
          }
        } catch {
          // Keep the last known status until the next explicit check.
        }
      }, 500)
    } catch (error) {
      showError(`无法初始化本地推理服务：${messageOf(error)}`)
    }
  }

  return {
    applySpeciesSuggestion,
    batchClearAnnotations,
    batchEditNotes,
    batchMarkFalseTrigger,
    bindSiteToAll,
    busy,
    cameras,
    checkDesktopDetectorUrl,
    checkDetector,
    confidencePercent,
    currentFileUrl,
    currentImageAspectRatio,
    currentIndex,
    currentRecord,
    reviewThumbnailUrls,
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
    deleteSelectedImages,
    directoryInput,
    failedDetectionIds,
    forgetImageSources,
    filterMode,
    filteredRecords,
    form,
    goToNext,
    goToPrevious,
    goToRecord,
    hasImageSource,
    imageCanvasElement,
    imageInput,
    imageUnavailableHint,
    isDetectionReviewed,
    markImageFalseTrigger,
    onFilesDropped,
    onFilesSelected,
    openReviewImage,
    pendingRecords,
    query,
    reviewLayout: reviewMode,
    reviewListPage,
    reviewListPageCount,
    reviewListPageRecords: reviewListRecords,
    reviewListPageSelected,
    reviewListPageSize,
    resetReviewState,
    reviewedRecords,
    runDetection,
    reattachCurrentImage,
    reattachInput,
    selectedDetectionIndex,
    selectDetection,
    selectedReviewImageIds,
    selectedReviewRecords,
    setReviewListPage,
    setReviewListPageSize,
    toggleReviewImageSelection,
    toggleReviewListPageSelection,
    saveAnnotation,
    siteFilter,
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
  }
}
