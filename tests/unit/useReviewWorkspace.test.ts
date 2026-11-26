import { effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { listImages, saveImages } from '../../src/db'
import { getImageObservations } from '../../src/observationState'
import type { ProjectStats, WorkspaceView } from '../../src/appTypes'
import { useReviewWorkspace } from '../../src/composables/useReviewWorkspace'
import type { Detection, ImageRecord, Project, SpeciesPrediction } from '../../src/types'

describe('review workspace SpeciesNet overlay confidence', () => {
  it('uses the selected raw candidate score only for its detection box', async () => {
    const candidate: SpeciesPrediction = {
      label: 'snow leopard',
      confidence: 0.52212,
      scientificName: 'panthera uncia',
      taxonRank: 'species',
      source: 'classifier_candidate',
    }
    const selectedDetection: Detection = {
      bbox: [0.1, 0.2, 0.5, 0.8],
      category: 'animal',
      speciesNetConfidence: 0.68899,
      detectorConfidence: 0.88,
      speciesPrediction: {
        label: 'panthera species',
        confidence: 0.68899,
        scientificName: 'panthera',
        taxonRank: 'genus',
        source: 'classifier+rollup_to_genus',
      },
      speciesCandidates: [candidate],
    }
    const otherDetection: Detection = {
      bbox: [0.5, 0.2, 0.9, 0.8],
      category: 'animal',
      speciesNetConfidence: 0.74,
      speciesPrediction: {
        label: 'leopard',
        confidence: 0.74,
        scientificName: 'panthera pardus',
        taxonRank: 'species',
        source: 'classifier',
      },
    }
    const record: ImageRecord = {
      id: 'image-1',
      projectId: 'project-1',
      fileName: 'image.jpg',
      filePath: 'image.jpg',
      detections: [selectedDetection, otherDetection],
      annotation: null,
      status: 'detected',
      importedAt: '2025-01-01T00:00:00Z',
    }
    const scope = effectScope()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const workspace = scope.run(() => useReviewWorkspace({
        currentProject: ref<Project | null>(null),
        records: ref<ImageRecord[]>([record]),
        projectStats: ref<ProjectStats>({}),
        view: ref<WorkspaceView>('review'),
        showProjectForm: ref(false),
        persistImages: async () => true,
        notify: () => {},
        showError: () => {},
      }))
      if (!workspace) throw new Error('Review workspace was not created.')
      const detections = workspace.currentRecord.value?.detections
      if (!detections || detections.length !== 2) throw new Error('Expected two detections.')
      const [selected, other] = detections
      if (!selected || !other) throw new Error('Expected both detections.')

      workspace.speciesConfidenceThreshold.value = 0.99
      expect(workspace.visibleDetections.value).toEqual([selected])
      workspace.speciesConfidenceThreshold.value = 0.65
      workspace.applySpeciesSuggestion(selected, candidate)

      expect(workspace.detectionOverlayLabel(selected)).toBe('目标1 · 雪豹 / Snow leopard 52%')
      expect(workspace.detectionOverlayLabel(other)).toBe('目标2 · Leopard 74%')

      workspace.form.englishName = 'Leopard'
      await nextTick()
      expect(workspace.detectionOverlayLabel(selected)).toBe('目标1 · 雪豹 / Leopard 69%')

      workspace.form.category = 'person'
      expect(workspace.detectionOverlayLabel(selected)).not.toContain('%')
      expect(workspace.detectionOverlayLabel(other)).toBe('目标2 · Leopard 74%')

      workspace.form.category = 'animal'
      other.annotation = {
        verified: true,
        category: 'person',
        annotatedBy: 'Reviewer',
        annotatedAt: '2025-01-01T00:00:00Z',
      }
      expect(workspace.detectionOverlayLabel(other)).not.toContain('%')
    } finally {
      scope.stop()
      warning.mockRestore()
    }
  })
})

function makeProject(id: string): Project {
  return {
    id,
    name: id,
    lead: '',
    year: 2025,
    region: '',
    notes: '',
    createdAt: '2025-01-01T00:00:00Z',
    sites: [
      { siteId: 'S1', siteName: 'Site 1', lon: 104.1, lat: 30.7 },
      { siteId: 'S2', siteName: 'Site 2', lon: 104.2, lat: 30.8 },
    ],
  }
}

function makeRecord(
  id: string,
  projectId: string,
  overrides: Partial<ImageRecord> = {},
): ImageRecord {
  return {
    id,
    projectId,
    fileName: `${id}.jpg`,
    filePath: `${id}.jpg`,
    detections: [],
    annotation: null,
    status: 'unprocessed',
    importedAt: '2025-01-01T00:00:00Z',
    ...overrides,
  }
}

function createWorkspace(recordList: ImageRecord[], projectId: string) {
  const scope = effectScope()
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const errors: string[] = []
  const notices: string[] = []
  const workspace = scope.run(() => useReviewWorkspace({
    currentProject: ref<Project | null>(makeProject(projectId)),
    records: ref(recordList),
    projectStats: ref<ProjectStats>({}),
    view: ref<WorkspaceView>('review'),
    showProjectForm: ref(false),
    persistImages: async (images) => {
      await saveImages(images)
      return true
    },
    notify: (message) => notices.push(message),
    showError: (message) => errors.push(message),
  }))
  if (!workspace) throw new Error('Review workspace was not created.')
  return {
    workspace,
    errors,
    notices,
    stop() {
      scope.stop()
      warning.mockRestore()
    },
  }
}

describe('review workspace record updates', () => {
  it('preserves annotations when a pending detection request finishes', async () => {
    const projectId = 'detection-race-project'
    const record = makeRecord('detection-race-image', projectId)
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)
    let resolveFetchStarted!: () => void
    const fetchStarted = new Promise<void>((resolve) => {
      resolveFetchStarted = resolve
    })
    let resolveFetch!: (response: Response) => void
    const fetchPromise = new Promise<Response>((resolve) => {
      resolveFetch = (response) => resolve(response)
    })
    vi.stubGlobal('window', { wildSiftDesktop: undefined })
    vi.stubGlobal('fetch', vi.fn(() => {
      resolveFetchStarted()
      return fetchPromise
    }))

    try {
      const file = new File(['jpeg'], record.fileName, { type: 'image/jpeg' })
      const input = { files: [file], value: 'selected' } as unknown as HTMLInputElement
      await workspace.onFilesSelected({ target: input } as unknown as Event)
      const detectionRun = workspace.runDetection([record])
      await fetchStarted

      workspace.form.taxonName = '雪豹'
      workspace.form.scientificName = 'Panthera uncia'
      await workspace.saveAnnotation()
      resolveFetch(new Response(JSON.stringify({
        detections: [{
          bbox: [0.1, 0.2, 0.8, 0.9],
          category: 'animal',
          speciesNetConfidence: 0.9,
        }],
      }), { status: 200 }))
      await detectionRun

      const saved = (await listImages(projectId))[0]
      expect(saved?.annotation?.taxonName).toBe('雪豹')
      expect(saved?.annotation?.scientificName).toBe('Panthera uncia')
      expect(saved?.detections).toHaveLength(1)
      expect(saved?.status).toBe('reviewed')
    } finally {
      vi.unstubAllGlobals()
      stop()
    }
  })

  it('confirms before rerunning detection over active edits or target drafts', async () => {
    const projectId = 'detection-drafts-rerun-project'
    const record = makeRecord('detection-drafts-rerun-image', projectId, {
      detections: [
        { id: 'target-1', bbox: [0.05, 0.1, 0.4, 0.8], category: 'animal' },
        { id: 'target-2', bbox: [0.55, 0.15, 0.95, 0.85], category: 'animal' },
      ],
      status: 'detected',
    })
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)
    const confirm = vi.fn(() => false)
    vi.stubGlobal('window', { confirm })

    try {
      workspace.form.taxonName = '未保存的雪豹'
      await workspace.runDetection([record])
      expect(confirm).toHaveBeenCalledOnce()
      expect(workspace.form.taxonName).toBe('未保存的雪豹')

      workspace.selectDetection(1)
      await workspace.runDetection([record])

      expect(confirm).toHaveBeenCalledTimes(2)
      expect(workspace.detectionReviewStatus(record, record.detections[0]!)).toBe('未保存')
    } finally {
      vi.unstubAllGlobals()
      stop()
    }
  })

  it('clears stale target annotations when correcting an image false-trigger label', async () => {
    const projectId = 'false-trigger-correction-project'
    const record = makeRecord('false-trigger-correction-image', projectId, {
      annotation: {
        verified: true,
        isFalseTrigger: true,
        category: 'false-trigger',
        annotatedBy: 'Reviewer',
        annotatedAt: '2025-01-01T00:00:00Z',
      },
      detections: [{
        id: 'stale-target',
        bbox: [0.1, 0.1, 0.8, 0.8],
        category: 'animal',
        annotation: {
          verified: true,
          category: 'animal',
          scientificName: 'Panthera uncia',
          annotatedBy: 'Reviewer',
          annotatedAt: '2025-01-01T00:00:00Z',
        },
      }],
      status: 'reviewed',
    })
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)

    try {
      workspace.form.category = 'animal'
      workspace.form.taxonName = '狮子'
      workspace.form.scientificName = 'Panthera leo'
      await workspace.saveAnnotation()

      const saved = (await listImages(projectId))[0]
      expect(saved?.annotation?.isFalseTrigger).toBe(false)
      expect(saved?.detections[0]?.annotation).toBeUndefined()
      expect(getImageObservations(saved!).map(({ annotation }) => annotation.scientificName))
        .toEqual(['Panthera leo'])
    } finally {
      stop()
    }
  })

  it('uses the selected site as the target while preserving other filters', async () => {
    const projectId = 'site-binding-project'
    const records = [
      makeRecord('site-binding-unassigned', projectId),
      makeRecord('site-binding-s1', projectId, { siteId: 'S1' }),
      makeRecord('site-binding-s2', projectId, { siteId: 'S2' }),
    ]
    const { workspace, stop } = createWorkspace(records, projectId)
    vi.stubGlobal('window', { confirm: vi.fn(() => true) })

    try {
      workspace.siteFilter.value = 'S1'
      await workspace.bindSiteToAll()

      expect(workspace.filteredRecords.value.map((record) => record.id)).toEqual([
        'site-binding-unassigned',
        'site-binding-s1',
        'site-binding-s2',
      ])
      expect(workspace.filteredRecords.value.every((record) => record.siteId === 'S1')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
      stop()
    }
  })

  it.each([-1, 1.5])('rejects invalid annotation counts (%s)', async (count) => {
    const projectId = `invalid-count-project-${count}`
    const record = makeRecord(`invalid-count-image-${count}`, projectId)
    await saveImages([record])
    const { workspace, errors, stop } = createWorkspace([record], projectId)

    try {
      workspace.form.count = count
      await workspace.saveAnnotation()

      expect(errors).toContain('数量须为空或大于等于 1 的整数。')
      expect((await listImages(projectId))[0]?.annotation).toBeNull()
    } finally {
      stop()
    }
  })

  it('allows an empty optional count', async () => {
    const projectId = 'empty-count-project'
    const record = makeRecord('empty-count-image', projectId)
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)

    try {
      workspace.form.count = ''
      await workspace.saveAnnotation()

      expect((await listImages(projectId))[0]?.annotation?.count).toBeUndefined()
    } finally {
      stop()
    }
  })

  it('relinks a renamed image to the selected record without losing annotations', async () => {
    const projectId = 'relink-project'
    const annotation = {
      verified: true,
      isFalseTrigger: false,
      category: 'animal' as const,
      taxonName: '雪豹',
      annotatedBy: 'Reviewer',
      annotatedAt: '2025-01-01T00:00:00Z',
    }
    const record = makeRecord('relink-image', projectId, {
      fileName: 'old-name.jpg',
      filePath: 'old-folder/old-name.jpg',
      localFilePath: '/old-folder/old-name.jpg',
      annotation,
      status: 'reviewed',
    })
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)
    const getPathForFile = vi.fn(() => '/new-folder/renamed.jpg')
    vi.stubGlobal('window', { wildSiftDesktop: { getPathForFile } })

    try {
      const file = new File(['jpeg'], 'renamed.jpg', { type: 'image/jpeg' })
      const input = { files: [file], value: 'selected' } as unknown as HTMLInputElement
      await workspace.reattachCurrentImage({ target: input } as unknown as Event)

      const saved = (await listImages(projectId))[0]
      expect(saved?.id).toBe(record.id)
      expect(saved?.fileName).toBe('renamed.jpg')
      expect(saved?.filePath).toBe('renamed.jpg')
      expect(saved?.localFilePath).toBe('/new-folder/renamed.jpg')
      expect(saved?.annotation).toEqual(annotation)
    } finally {
      vi.unstubAllGlobals()
      stop()
    }
  })

  it('searches scientific names as well as common names', () => {
    const projectId = 'scientific-search-project'
    const record = makeRecord('scientific-search-image', projectId, {
      annotation: {
        verified: true,
        isFalseTrigger: false,
        category: 'animal',
        scientificName: 'Panthera leo',
        annotatedBy: 'Reviewer',
        annotatedAt: '2025-01-01T00:00:00Z',
      },
      status: 'reviewed',
    })
    const { workspace, stop } = createWorkspace([record], projectId)

    try {
      workspace.query.value = 'panthera leo'
      expect(workspace.filteredRecords.value.map((item) => item.id)).toEqual([record.id])
    } finally {
      stop()
    }
  })

  it('keeps target edits as drafts and saves all detections in one image-level save', async () => {
    const projectId = 'multiple-observations-project'
    const record = makeRecord('multiple-observations-image', projectId, {
      detections: [
        {
          id: 'target-leopard',
          bbox: [0.05, 0.1, 0.4, 0.8],
          category: 'animal',
          speciesNetConfidence: 0.92,
        },
        {
          id: 'target-boar',
          bbox: [0.55, 0.15, 0.95, 0.85],
          category: 'animal',
          speciesNetConfidence: 0.88,
        },
      ],
      status: 'detected',
    })
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)

    try {
      expect(workspace.selectedDetectionIndex.value).toBe(0)
      workspace.form.taxonName = '雪豹'
      workspace.form.scientificName = 'Panthera uncia'
      workspace.selectDetection(1)

      expect(workspace.detectionReviewStatus(record, record.detections[0]!)).toBe('未保存')
      expect((await listImages(projectId))[0]?.detections.every((detection) => !detection.annotation)).toBe(true)

      workspace.form.taxonName = '野猪'
      workspace.form.scientificName = 'Sus scrofa'
      await workspace.saveAnnotation(true)

      const saved = (await listImages(projectId))[0]
      expect(saved?.detections[0]?.annotation?.scientificName).toBe('Panthera uncia')
      expect(saved?.detections[1]?.annotation?.scientificName).toBe('Sus scrofa')
      expect(saved?.status).toBe('reviewed')
      expect(workspace.reviewedRecords.value).toBe(1)
    } finally {
      stop()
    }
  })

  it('saves one false detection independently from a valid target', async () => {
    const projectId = 'mixed-false-detection-project'
    const record = makeRecord('mixed-false-detection-image', projectId, {
      detections: [
        {
          id: 'target-false-positive',
          bbox: [0.05, 0.1, 0.4, 0.8],
          category: 'animal',
        },
        {
          id: 'target-real-animal',
          bbox: [0.55, 0.15, 0.95, 0.85],
          category: 'animal',
        },
      ],
      status: 'detected',
    })
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)

    try {
      workspace.form.category = 'false-trigger'
      workspace.selectDetection(1)
      expect(workspace.detectionReviewStatus(record, record.detections[0]!)).toBe('未保存')

      workspace.form.taxonName = '雪豹'
      workspace.form.scientificName = 'Panthera uncia'
      await workspace.saveAnnotation()

      const saved = (await listImages(projectId))[0]
      expect(saved?.annotation).toBeNull()
      expect(saved?.detections[0]?.annotation?.category).toBe('false-trigger')
      expect(saved?.detections[0]?.annotation?.scientificName).toBeUndefined()
      expect(saved?.detections[1]?.annotation?.category).toBe('animal')
      expect(saved?.detections[1]?.annotation?.scientificName).toBe('Panthera uncia')
      expect(saved?.status).toBe('reviewed')
      expect(getImageObservations(saved!).map(({ annotation }) => annotation.category))
        .toEqual(['false-trigger', 'animal'])
      expect(workspace.detectionReviewStatus(saved!, saved!.detections[0]!)).toBe('已标记误检')
    } finally {
      stop()
    }
  })

  it('keeps the explicit whole-image false-trigger action available', async () => {
    const projectId = 'whole-image-false-trigger-project'
    const record = makeRecord('whole-image-false-trigger-image', projectId, {
      detections: [
        { id: 'target-1', bbox: [0.05, 0.1, 0.4, 0.8], category: 'animal' },
        { id: 'target-2', bbox: [0.55, 0.15, 0.95, 0.85], category: 'animal' },
      ],
      status: 'detected',
    })
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)

    try {
      expect(workspace.markImageFalseTrigger()).toBe(true)
      expect(workspace.selectedDetectionIndex.value).toBeNull()
      await workspace.saveAnnotation()

      const saved = (await listImages(projectId))[0]
      expect(saved?.annotation?.isFalseTrigger).toBe(true)
      expect(getImageObservations(saved!)).toHaveLength(1)
      expect(saved?.detections.every((detection) => !detection.annotation)).toBe(true)
    } finally {
      stop()
    }
  })

  it('does not save stale animal names when reclassifying a target as a person', async () => {
    const projectId = 'reclassified-target-project'
    const record = makeRecord('reclassified-target-image', projectId, {
      detections: [{
        id: 'target-animal',
        bbox: [0.1, 0.1, 0.8, 0.8],
        category: 'animal',
      }],
      status: 'detected',
    })
    await saveImages([record])
    const { workspace, stop } = createWorkspace([record], projectId)

    try {
      workspace.form.category = 'person'
      workspace.form.taxonName = '雪豹'
      workspace.form.englishName = 'snow leopard'
      workspace.form.scientificName = 'Panthera uncia'
      await workspace.saveAnnotation()

      const saved = (await listImages(projectId))[0]
      const detection = saved?.detections[0]
      expect(detection?.annotation?.category).toBe('person')
      expect(detection?.annotation?.taxonName).toBeUndefined()
      expect(detection?.annotation?.englishName).toBeUndefined()
      expect(detection?.annotation?.scientificName).toBeUndefined()
      expect(workspace.detectionReviewCategory(saved!, detection!)).toBe('person')
      expect(workspace.detectionReviewLabel(saved!, detection!)).not.toContain('snow leopard')
    } finally {
      stop()
    }
  })

  it('switches detection targets while preserving the previous target draft', () => {
    const projectId = 'unsaved-detection-project'
    const record = makeRecord('unsaved-detection-image', projectId, {
      detections: [
        { id: 'unsaved-target-1', bbox: [0.05, 0.1, 0.4, 0.8], category: 'animal' },
        { id: 'unsaved-target-2', bbox: [0.55, 0.15, 0.95, 0.85], category: 'animal' },
      ],
      status: 'detected',
    })
    const { workspace, stop } = createWorkspace([record], projectId)
    const confirm = vi.fn(() => false)
    vi.stubGlobal('window', { confirm })

    try {
      workspace.form.taxonName = '未保存的物种'
      workspace.selectDetection(1)

      expect(confirm).not.toHaveBeenCalled()
      expect(workspace.selectedDetectionIndex.value).toBe(1)
      expect(workspace.detectionReviewStatus(record, record.detections[0]!)).toBe('未保存')
      expect(workspace.form.taxonName).toBe('')

      workspace.selectDetection(0)
      expect(workspace.form.taxonName).toBe('未保存的物种')
    } finally {
      vi.unstubAllGlobals()
      stop()
    }
  })

  it('shows and applies SpeciesNet candidates only for the selected detection', () => {
    const projectId = 'selected-detection-candidates'
    const firstCandidate: SpeciesPrediction = {
      label: 'snow leopard',
      confidence: 0.9,
      scientificName: 'Panthera uncia',
      taxonRank: 'species',
      source: 'classifier_candidate',
    }
    const secondCandidate: SpeciesPrediction = {
      label: 'wild boar',
      confidence: 0.91,
      scientificName: 'Sus scrofa',
      taxonRank: 'species',
      source: 'classifier_candidate',
    }
    const first: Detection = {
      id: 'candidate-target-1',
      bbox: [0.05, 0.1, 0.4, 0.8],
      category: 'animal',
      speciesNetConfidence: 0.94,
      speciesPrediction: firstCandidate,
      speciesCandidates: [firstCandidate],
    }
    const second: Detection = {
      id: 'candidate-target-2',
      bbox: [0.55, 0.15, 0.95, 0.85],
      category: 'animal',
      speciesNetConfidence: 0.91,
      speciesPrediction: secondCandidate,
      speciesCandidates: [secondCandidate],
    }
    const record = makeRecord('candidate-image', projectId, {
      detections: [first, second],
      status: 'detected',
    })
    const { workspace, errors, stop } = createWorkspace([record], projectId)

    try {
      expect(workspace.speciesPredictions.value).toEqual([first])
      expect(workspace.speciesCandidatePredictions.value.map((item) => item.candidate)).toEqual([firstCandidate])

      workspace.selectDetection(1)
      expect(workspace.speciesPredictions.value).toEqual([second])
      expect(workspace.speciesCandidatePredictions.value.map((item) => item.candidate)).toEqual([secondCandidate])
      workspace.applySpeciesSuggestion(second, secondCandidate)
      expect(workspace.selectedDetectionIndex.value).toBe(1)
      expect(workspace.form.scientificName).toBe('Sus scrofa')

      workspace.applySpeciesSuggestion(first, firstCandidate)
      expect(workspace.selectedDetectionIndex.value).toBe(1)
      expect(errors).toContain('请先选中对应检测目标，再填入物种建议。')
    } finally {
      stop()
    }
  })
})
