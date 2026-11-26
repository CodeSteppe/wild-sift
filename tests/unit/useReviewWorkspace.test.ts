import { effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { listImages, saveImages } from '../../src/db'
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

      workspace.applySpeciesSuggestion(selected, candidate)

      expect(workspace.detectionOverlayLabel(selected)).toBe('雪豹 / Snow leopard 52%')
      expect(workspace.detectionOverlayLabel(other)).toBe('雪豹 / Snow leopard 74%')

      workspace.form.englishName = 'Leopard'
      await nextTick()
      expect(workspace.detectionOverlayLabel(selected)).toBe('雪豹 / Leopard 69%')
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
})
