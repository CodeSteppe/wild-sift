import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue'
import { deleteImageRecord, updateImageRecord as updateStoredImageRecord } from '../db'
import { messageOf } from '../errorMessage'
import { makeImageRecord } from '../parsing'
import { bilingualSpeciesName, chineseSpeciesName, englishSpeciesName } from '../speciesNames'
import type { WorkspaceView, ProjectStats } from '../appTypes'
import type { Annotation, AnnotationCategory, Detection, ImageRecord, Project, SpeciesPrediction } from '../types'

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

  const reviewedRecords = computed(() => records.value.filter((record) => record.annotation?.verified).length)
  const pendingRecords = computed(() => records.value.length - reviewedRecords.value)
  const cameras = computed(() => [...new Set(records.value.map((record) => record.cameraId).filter(Boolean))].sort() as string[])
  const speciesOptions = computed(() => [...new Set(records.value.map((record) => record.annotation?.taxonName).filter(Boolean))].sort() as string[])
  const searchText = computed(() => query.value.trim().toLowerCase())
  function matchesReviewFilters(record: ImageRecord, includeSiteFilter = true): boolean {
    if (filterMode.value === 'pending' && record.annotation?.verified) return false
    if (filterMode.value === 'reviewed' && !record.annotation?.verified) return false
    if (filterMode.value === 'empty' && !record.annotation?.isFalseTrigger) return false
    if (filterMode.value === 'detections' && record.detections.length === 0) return false
    if (filterMode.value === 'metadata' && record.captureTime && record.cameraId) return false
    if (cameraFilter.value && record.cameraId !== cameraFilter.value) return false
    if (includeSiteFilter && siteFilter.value && record.siteId !== siteFilter.value) return false
    if (speciesFilter.value && record.annotation?.taxonName !== speciesFilter.value) return false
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
      speciesLabels,
    ].filter(Boolean).join(' ').toLowerCase()
    return !searchText.value || searchable.includes(searchText.value)
  }
  const filteredRecords = computed(() => records.value.filter((record) => matchesReviewFilters(record)))
  const siteBindingTargets = computed(() => records.value.filter((record) => matchesReviewFilters(record, false)))
  const currentRecord = computed(() => filteredRecords.value[currentIndex.value] ?? null)
  const speciesPredictions = computed(() => {
    if (form.category !== 'animal') return []
    return currentRecord.value?.detections.filter(
      (detection) => detection.speciesPrediction
        && detection.speciesPrediction.confidence >= speciesConfidenceThreshold.value,
    ) ?? []
  })
  const speciesCandidatePredictions = computed(() => {
    if (form.category !== 'animal') return []
    return currentRecord.value?.detections
      .filter((detection) => detection.category === 'animal')
      .flatMap((detection) => (detection.speciesCandidates ?? []).map((candidate) => ({
        detection,
        candidate,
      }))) ?? []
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
  const detectionOverlayWidth = computed(() => {
    const aspectRatio = currentImageAspectRatio.value
    const { width, height } = imageCanvasSize.value
    return aspectRatio && width > 0 && height > 0 ? Math.min(width, height * aspectRatio) : 100
  })
  const detectionOverlayHeight = computed(() => currentImageAspectRatio.value
    ? detectionOverlayWidth.value / currentImageAspectRatio.value
    : 100)

  watch(currentRecord, (record) => {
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
    for (const imageId of deletedIds) localFiles.delete(imageId)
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
    const count = typeof form.count === 'number' ? form.count : undefined
    if (count !== undefined && (!Number.isInteger(count) || count < 1)) {
      showError('数量须为空或大于等于 1 的整数。')
      return
    }
    const previousIndex = currentIndex.value
    const nextRecordId = filteredRecords.value[previousIndex + 1]?.id
    const annotation: Annotation = {
      verified: true,
      isFalseTrigger: form.category === 'false-trigger',
      category: form.category,
      taxonName: form.taxonName.trim() || undefined,
      englishName: form.englishName.trim() || undefined,
      scientificName: form.scientificName.trim() || undefined,
      count,
      individualId: form.individualId.trim() || undefined,
      notes: form.notes.trim() || undefined,
      annotatedBy: form.annotatedBy.trim() || '未填写',
      annotatedAt: new Date().toISOString(),
    }
    const updated = await persistImageUpdate(record.id, (latest) => ({
      ...latest,
      captureTime: form.captureTime || undefined,
      cameraId: form.cameraId.trim() || undefined,
      siteId: form.siteId || undefined,
      annotation,
      status: 'reviewed',
    }))
    if (!updated) return
    records.value = records.value.map((item) => item.id === record.id
      ? {
          ...item,
          captureTime: updated.captureTime,
          cameraId: updated.cameraId,
          siteId: updated.siteId,
          annotation: updated.annotation,
          status: 'reviewed',
        }
      : item)
    if (currentProject.value) {
      projectStats.value[currentProject.value.id] = { images: records.value.length, reviewed: reviewedRecords.value }
    }
    if (moveNext) {
      const nextIndex = nextRecordId ? filteredRecords.value.findIndex((item) => item.id === nextRecordId) : -1
      currentIndex.value = nextIndex >= 0 ? nextIndex : Math.min(previousIndex, filteredRecords.value.length - 1)
    } else notify('标注已保存在本地。')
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
    if (busy.value) {
      showError('推理队列运行期间不能批量修改标注。')
      return
    }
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
          if (item.speciesCandidates?.length) return true
          const confidence = speciesNetConfidence(item)
          return confidence !== undefined && Number.isFinite(confidence) && confidence >= confidenceThreshold
        })
        const updated = await persistImageUpdate(record.id, (latest) => ({
          ...latest,
          detections,
          status: latest.annotation?.verified ? 'reviewed' : 'detected',
        }))
        if (!updated) {
          failedDetectionIds.value.push(record.id)
          detectionProgress.value += 1
          continue
        }
        records.value = records.value.map((item) => item.id === record.id
          ? {
              ...item,
              detections: updated.detections,
              status: item.annotation?.verified ? 'reviewed' : updated.status,
            }
          : item)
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
    const confidence = form.category === 'animal' && detection.category === 'animal'
      ? selectedSpeciesConfidence(detection) ?? speciesNetConfidence(detection)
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
    if (busy.value || view.value !== 'review' || showProjectForm.value || isEditingTarget(event.target)) return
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
    onFilesDropped,
    onFilesSelected,
    pendingRecords,
    query,
    resetReviewState,
    reviewedRecords,
    runDetection,
    reattachCurrentImage,
    reattachInput,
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
