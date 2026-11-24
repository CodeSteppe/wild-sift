import { effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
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
