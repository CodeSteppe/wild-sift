import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue'
import { deleteImageRecord, updateImageRecord as updateStoredImageRecord } from '../db'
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
  const imageMetadataDrafts = new Map<string, ImageMetadataDraft>()
  let skipDraftCaptureForImageId: string | null = null
  let previewRequest = 0
  const currentIndex = ref(0)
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
  const currentImageAspectRatio = ref<number | null>(null)
  const speciesConfidenceThreshold = ref(0.65)
  const selectedSpeciesCandidate = ref<{
    recordId: string
    detection: Detection
    candidate: SpeciesPrediction
  } | null>(null)
  const selectedDetectionId = ref<string | null>(null)
  const detectorUrl = ref('http://127.0.0.1:8000')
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
      speciesLabels,
    ].filter(Boolean).join(' ').toLowerCase()
    return !searchText.value || searchable.includes(searchText.value)
  }
  const filteredRecords = computed(() => records.value.filter((record) => matchesReviewFilters(record)))
  const siteBindingTargets = computed(() => records.value.filter((record) => matchesReviewFilters(record, false)))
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
    const isAnimal = form.category === 'animal'
    const isFalseTrigger = form.category === 'false-trigger'
    detectionDrafts.set(detectionDraftKey(record, detection, detectionIndex), {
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

  function clearDetectionDrafts(recordId: string): void {
    for (const key of detectionDrafts.keys()) {
      if (key.startsWith(`${recordId}:`)) detectionDrafts.delete(key)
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

  function selectDetection(index: number, record = currentRecord.value): void {
    const detection = record?.detections[index]
    if (!record || !detection) return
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
      || record.detections.some((detection) => detection.annotation?.verified)
      || (detectionIndex !== null && hasUnsavedDetectionChanges(record, detectionIndex))
    if (
      record.detections.length > 0
      && hasPendingTargetWork
      && !window.confirm('标记整张影像为假触发会覆盖并排除本张影像的所有目标标注。是否继续？')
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

  watch([filterMode, query, cameraFilter, siteFilter, speciesFilter, startDateFilter, endDateFilter], () => {
    currentIndex.value = 0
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
    window.removeEventListener('keydown', onKeydown)
    imageCanvasResizeObserver?.disconnect()
    imageCanvasResizeObserver = null
    if (currentFileUrl.value) URL.revokeObjectURL(currentFileUrl.value)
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
    query.value = ''
    siteFilter.value = ''
    cameraFilter.value = ''
    speciesFilter.value = ''
    startDateFilter.value = ''
    endDateFilter.value = ''
  }

  function forgetImageSources(imageIds: string[]): void {
    const deletedIds = new Set(imageIds)
    if (currentRecord.value && deletedIds.has(currentRecord.value.id)) {
      skipDraftCaptureForImageId = currentRecord.value.id
    }
    for (const imageId of deletedIds) localFiles.delete(imageId)
    for (const imageId of deletedIds) {
      imageMetadataDrafts.delete(imageId)
      for (const key of detectionDrafts.keys()) {
        if (key.startsWith(`${imageId}:`)) detectionDrafts.delete(key)
      }
    }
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
      let localFilePath: string | undefined
      if (window.wildSiftDesktop) {
        localFilePath = window.wildSiftDesktop.getPathForFile(file)
        if (!localFilePath) throw new Error(`无法读取影像「${file.name}」的本机路径。`)
      }
      const updated: ImageRecord = {
        ...record,
        fileName: file.name,
        filePath: file.webkitRelativePath || file.name,
        localFilePath,
      }
      if (!await persistImages([updated])) return
      localFiles.set(record.id, file)
      records.value = records.value.map((item) => item.id === record.id ? updated : item)
      fileVersion.value += 1
      notify(`已将「${file.name}」重新关联到现有影像记录；原有标注和检测结果已保留。`)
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
          const draft = detectionDrafts.get(detectionDraftKey(latest, detection, index))
          if (draft) {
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
        status: 'reviewed',
      }
    })
    if (!updated) return
    skipDraftCaptureForImageId = record.id
    records.value = records.value.map((item) => item.id === record.id ? updated : item)
    clearRecordDrafts(record.id)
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
    const targets = filteredRecords.value.filter((record) =>
      record.annotation || record.detections.some((detection) => detection.annotation),
    )
    if (!targets.length || !window.confirm(`清除筛选结果中 ${targets.length} 张影像的标注？此操作无法撤销。`)) return
    const updated = targets.map((record) => ({
      ...record,
      annotation: null,
      detections: record.detections.map(({ annotation: _annotation, ...detection }) => detection),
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
    if (busy.value) {
      showError('推理队列运行期间不能批量修改标注。')
      return
    }
    const targets = filteredRecords.value.filter((record) =>
      record.annotation || record.detections.some((detection) => detection.annotation),
    )
    if (!targets.length) return
    const notes = window.prompt(`为筛选结果中的 ${targets.length} 张影像设置备注：`, '')
    if (notes === null) return
    const updated = targets.map((record) => ({
      ...record,
      annotation: record.annotation
        ? { ...record.annotation, notes: notes.trim() || undefined }
        : null,
      detections: record.detections.map((detection) => detection.annotation
        ? { ...detection, annotation: { ...detection.annotation, notes: notes.trim() || undefined } }
        : detection),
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
    const activeRecord = currentRecord.value
    const activeDetectionIndex = selectedDetectionIndex.value
    const hasUnsavedActiveAnnotation = (record: ImageRecord): boolean => {
      if (record.id !== activeRecord?.id) return false
      return activeDetectionIndex === null
        ? hasUnsavedAnnotationChanges(record)
        : hasUnsavedDetectionChanges(record, activeDetectionIndex)
    }
    const willDiscardAnnotations = targets.some((record) =>
      record.detections.some((detection) => detection.annotation?.verified)
      || hasDetectionDrafts(record)
      || hasUnsavedActiveAnnotation(record),
    )
    if (
      willDiscardAnnotations
      && !window.confirm('重新运行检测会替换检测框，并清除已有的框级标注和当前未保存的标注修改。是否继续？')
    ) return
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
          const nextRecord = {
            ...latest,
            annotation: latest.annotation?.isFalseTrigger && detections.length
              ? null
              : latest.annotation,
            detections,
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
        clearDetectionDrafts(record.id)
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
    if (index >= 0 && detectionDrafts.has(detectionDraftKey(record, detection, index))) return '未保存'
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
    return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName))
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
    deleteCurrentImage,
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
    pendingRecords,
    query,
    resetReviewState,
    reviewedRecords,
    runDetection,
    reattachCurrentImage,
    reattachInput,
    selectedDetectionIndex,
    selectDetection,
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
