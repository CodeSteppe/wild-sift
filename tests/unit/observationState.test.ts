import { describe, expect, it } from 'vitest'
import { getImageObservations, isDetectionReviewed, isImageReviewed } from '../../src/observationState'
import type { DetectionAnnotation, ImageRecord } from '../../src/types'

function makeRecord(overrides: Partial<ImageRecord> = {}): ImageRecord {
  return {
    id: 'image-1',
    projectId: 'project-1',
    fileName: 'image.jpg',
    filePath: 'image.jpg',
    detections: [],
    annotation: null,
    status: 'detected',
    importedAt: '2025-01-01T00:00:00Z',
    ...overrides,
  }
}

function detectionAnnotation(scientificName: string): DetectionAnnotation {
  return {
    verified: true,
    category: 'animal',
    scientificName,
    annotatedBy: 'Reviewer',
    annotatedAt: '2025-01-01T00:00:00Z',
  }
}

describe('per-detection review state', () => {
  it('includes independently identified manual observations without inventing detection boxes', () => {
    const record = makeRecord({
      detections: [{ id: 'box-1', bbox: [0, 0, 1, 1], category: 'animal', annotation: detectionAnnotation('Panthera uncia') }],
      manualObservations: [{ ...detectionAnnotation('Sus scrofa'), id: 'manual-1' }],
    })
    expect(getImageObservations(record).map((item) => [item.annotation.scientificName, item.detection?.id, item.manualObservationId]))
      .toEqual([['Panthera uncia', 'box-1', undefined], ['Sus scrofa', undefined, 'manual-1']])
  })

  it('does not export manual observations from incomplete or blank reviews', () => {
    const manualObservations = [{ ...detectionAnnotation('Sus scrofa'), id: 'manual-1' }]
    const pending = makeRecord({ detections: [{ bbox: [0, 0, 1, 1], category: 'animal' }], manualObservations })
    expect(getImageObservations(pending)).toEqual([])
    const blank = makeRecord({
      annotation: { verified: true, isFalseTrigger: true, category: 'false-trigger', annotatedBy: 'Reviewer', annotatedAt: '2025-01-01T00:00:00Z' },
      manualObservations,
    })
    expect(getImageObservations(blank)).toHaveLength(1)
    expect(getImageObservations(blank)[0]?.annotation.category).toBe('false-trigger')
  })
  it('exports separately verified detections as separate image observations', () => {
    const record = makeRecord({
      detections: [
        { id: 'box-1', bbox: [0, 0, 0.4, 0.8], category: 'animal', annotation: detectionAnnotation('Panthera uncia') },
        { id: 'box-2', bbox: [0.5, 0.1, 1, 0.9], category: 'animal', annotation: detectionAnnotation('Sus scrofa') },
      ],
    })

    expect(isImageReviewed(record)).toBe(true)
    expect(getImageObservations(record).map(({ annotation, detection }) => [
      annotation.scientificName,
      detection?.id,
    ])).toEqual([
      ['Panthera uncia', 'box-1'],
      ['Sus scrofa', 'box-2'],
    ])
  })

  it('does not mark an image reviewed while any detected object is unannotated', () => {
    const record = makeRecord({
      detections: [
        { id: 'box-1', bbox: [0, 0, 0.4, 0.8], category: 'animal', annotation: detectionAnnotation('Panthera uncia') },
        { id: 'box-2', bbox: [0.5, 0.1, 1, 0.9], category: 'animal' },
      ],
    })

    expect(isDetectionReviewed(record, record.detections[0]!)).toBe(true)
    expect(isDetectionReviewed(record, record.detections[1]!)).toBe(false)
    expect(isImageReviewed(record)).toBe(false)
    expect(getImageObservations(record)).toEqual([])
  })

  it('preserves a legacy image-level annotation as one observation', () => {
    const annotation = {
      verified: true,
      isFalseTrigger: false,
      category: 'animal' as const,
      scientificName: 'Panthera uncia',
      annotatedBy: 'Legacy reviewer',
      annotatedAt: '2025-01-01T00:00:00Z',
    }
    const record = makeRecord({
      annotation,
      detections: [
        { id: 'box-1', bbox: [0, 0, 0.4, 0.8], category: 'animal' },
        { id: 'box-2', bbox: [0.5, 0.1, 1, 0.9], category: 'animal' },
      ],
    })

    const observations = getImageObservations(record)
    expect(observations).toHaveLength(1)
    expect(observations[0]?.annotation.scientificName).toBe('Panthera uncia')
    expect(observations[0]?.detection).toBeUndefined()
  })

  it('uses per-detection labels and falls back to a legacy image label for untouched boxes', () => {
    const annotation = {
      verified: true,
      isFalseTrigger: false,
      category: 'animal' as const,
      scientificName: 'Panthera pardus',
      annotatedBy: 'Legacy reviewer',
      annotatedAt: '2025-01-01T00:00:00Z',
    }
    const record = makeRecord({
      annotation,
      detections: [
        {
          id: 'box-1',
          bbox: [0, 0, 0.4, 0.8],
          category: 'animal',
          annotation: detectionAnnotation('Panthera uncia'),
        },
        { id: 'box-2', bbox: [0.5, 0.1, 1, 0.9], category: 'animal' },
      ],
    })

    expect(getImageObservations(record).map(({ annotation: item }) => item.scientificName))
      .toEqual(['Panthera uncia', 'Panthera pardus'])
  })

  it('keeps false-trigger annotations image-level', () => {
    const record = makeRecord({
      annotation: {
        verified: true,
        isFalseTrigger: true,
        category: 'false-trigger',
        annotatedBy: 'Reviewer',
        annotatedAt: '2025-01-01T00:00:00Z',
      },
      detections: [{ id: 'box-1', bbox: [0, 0, 1, 1], category: 'animal' }],
    })

    const observations = getImageObservations(record)
    expect(observations).toHaveLength(1)
    expect('isFalseTrigger' in observations[0]!.annotation).toBe(true)
  })

  it('keeps a false detection reviewed without suppressing real detections', () => {
    const falseAnnotation: DetectionAnnotation = {
      verified: true,
      category: 'false-trigger',
      annotatedBy: 'Reviewer',
      annotatedAt: '2025-01-01T00:00:00Z',
    }
    const record = makeRecord({
      detections: [
        {
          id: 'false-box',
          bbox: [0, 0, 0.4, 0.8],
          category: 'animal',
          annotation: falseAnnotation,
        },
        {
          id: 'real-box',
          bbox: [0.5, 0.1, 1, 0.9],
          category: 'animal',
          annotation: detectionAnnotation('Panthera uncia'),
        },
      ],
    })

    expect(isImageReviewed(record)).toBe(true)
    expect(getImageObservations(record).map(({ annotation, detection }) => [
      annotation.category,
      detection?.id,
    ])).toEqual([
      ['false-trigger', 'false-box'],
      ['animal', 'real-box'],
    ])
  })
})
