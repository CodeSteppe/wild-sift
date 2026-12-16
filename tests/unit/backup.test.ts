import { describe, expect, it } from 'vitest'
import { createProjectBackup, parseProjectBackup } from '../../src/backup'
import type { ImageRecord, Project } from '../../src/types'

const project: Project = {
  id: 'project-1',
  name: 'Survey',
  lead: '',
  year: 2025,
  region: '',
  notes: '',
  createdAt: '2025-01-01T00:00:00Z',
  sites: [],
  dataLicense: 'CC-BY-4.0',
  mediaLicense: 'CC0-1.0',
}

const image: ImageRecord = {
  id: 'image-1',
  projectId: project.id,
  fileName: 'CAM01.JPG',
  filePath: 'CAM01.JPG',
  sha256: 'a'.repeat(64),
  localFilePath: '/private/images/CAM01.JPG',
  detections: [{
    bbox: [0.1, 0.2, 0.8, 0.9],
    category: 'animal',
    speciesNetConfidence: 0.9,
    speciesPrediction: {
      label: 'leopard cat',
      confidence: 0.9,
      source: 'classifier',
    },
    speciesCandidates: [{
      label: 'snow leopard',
      confidence: 0.52212,
      scientificName: 'Panthera uncia',
      taxonRank: 'species',
      source: 'classifier_candidate',
    }],
  }],
  annotation: {
    verified: true,
    isFalseTrigger: false,
    category: 'animal',
    annotatedBy: 'Reviewer',
    annotatedAt: '2025-07-12T08:00:00Z',
  },
  status: 'reviewed',
  importedAt: '2025-07-12T08:00:00Z',
}

describe('project backup schema', () => {
  it('round-trips custom taxonomy and manually added observations', () => {
    const customProject: Project = {
      ...project,
      customTaxonomyPaths: [['自定义纲', '自定义目', '', '']],
      customTaxa: [{ id: 'taxon-1', ranks: ['自定义纲', '自定义目', '', ''], taxonName: '测试物种', scientificName: 'Testus example' }],
    }
    const customImage: ImageRecord = {
      ...image,
      manualObservations: [{ id: 'manual-1', verified: true, category: 'animal', taxonName: '测试物种', scientificName: 'Testus example', annotatedBy: 'Reviewer', annotatedAt: '2025-07-12T08:00:00Z' }],
    }
    const restored = parseProjectBackup(JSON.stringify(createProjectBackup(customProject, [customImage])))
    expect(restored.project.customTaxa).toEqual(customProject.customTaxa)
    expect(restored.project.customTaxonomyPaths).toEqual(customProject.customTaxonomyPaths)
    expect(restored.images[0]?.manualObservations).toEqual(customImage.manualObservations)
  })

  it('rejects invalid manual observations rather than restoring them as reviewed data', () => {
    const backup = createProjectBackup(project, [image])
    const invalid = { ...backup, images: [{ ...backup.images[0], manualObservations: [{ id: 'x', verified: true, category: 'animal', count: 0 }] }] }
    expect(() => parseProjectBackup(JSON.stringify(invalid))).toThrow('备份影像记录无效')
  })
  it('round-trips valid data without local filesystem paths', () => {
    const backup = createProjectBackup(project, [image])
    const expectedImage = { ...image }
    delete expectedImage.localFilePath
    expect(backup.images[0]).not.toHaveProperty('localFilePath')
    expect(parseProjectBackup(JSON.stringify(backup))).toEqual({
      project,
      images: [expectedImage],
    })
  })

  it('rejects records whose project ID does not match the backup project', () => {
    const backup = {
      ...createProjectBackup(project, []),
      images: [{ ...image, projectId: 'another-project' }],
    }

    expect(() => parseProjectBackup(JSON.stringify(backup))).toThrow('备份影像记录无效')
  })

  it('rejects invalid SHA-256 fingerprints', () => {
    const backup = {
      ...createProjectBackup(project, []),
      images: [{ ...image, sha256: 'not-a-sha256' }],
    }

    expect(() => parseProjectBackup(JSON.stringify(backup))).toThrow('备份影像记录无效')
  })

  it('rejects unsupported project data licenses', () => {
    const backup = {
      ...createProjectBackup(project, []),
      project: { ...project, dataLicense: 'custom-license' },
    }

    expect(() => parseProjectBackup(JSON.stringify(backup))).toThrow('备份内容不符合项目数据结构')
  })

  it('rejects unsupported project media licenses', () => {
    const backup = {
      ...createProjectBackup(project, []),
      project: { ...project, mediaLicense: 'custom-license' },
    }

    expect(() => parseProjectBackup(JSON.stringify(backup))).toThrow('备份内容不符合项目数据结构')
  })

  it('accepts older backups without project licenses', () => {
    const legacyBackup = createProjectBackup(project, [])
    delete legacyBackup.project.dataLicense
    delete legacyBackup.project.mediaLicense

    expect(parseProjectBackup(JSON.stringify(legacyBackup)).project).toEqual(legacyBackup.project)
  })

  it('rejects detections with non-normalized bounding boxes', () => {
    const backup = {
      ...createProjectBackup(project, []),
      images: [{
        ...image,
        detections: [{ bbox: [0, 0, 1.2, 1], category: 'animal' }],
      }],
    }

    expect(() => parseProjectBackup(JSON.stringify(backup))).toThrow('备份影像记录无效')
  })

  it('rejects species candidates with invalid confidence values', () => {
    const backup = {
      ...createProjectBackup(project, []),
      images: [{
        ...image,
        detections: [{
          ...image.detections[0],
          speciesCandidates: [{
            label: 'snow leopard',
            confidence: 1.2,
            source: 'classifier_candidate',
          }],
        }],
      }],
    }

    expect(() => parseProjectBackup(JSON.stringify(backup))).toThrow('备份影像记录无效')
  })

  it.each([0, -1, 1.5])('rejects invalid annotation counts in backups (%s)', (count) => {
    const backup = {
      ...createProjectBackup(project, []),
      images: [{
        ...image,
        annotation: { ...image.annotation!, count },
      }],
    }

    expect(() => parseProjectBackup(JSON.stringify(backup))).toThrow('备份影像记录无效')
  })

  it('round-trips annotations attached to individual detections', () => {
    const detectionAnnotation = {
      verified: true,
      category: 'animal' as const,
      taxonName: '雪豹',
      englishName: 'snow leopard',
      scientificName: 'Panthera uncia',
      count: 1,
      annotatedBy: 'Reviewer',
      annotatedAt: '2025-07-12T08:00:00Z',
    }
    const annotatedImage: ImageRecord = {
      ...image,
      annotation: null,
      detections: [{
        ...image.detections[0]!,
        id: 'detection-1',
        annotation: detectionAnnotation,
      }],
    }
    const backup = createProjectBackup(project, [annotatedImage])
    const expectedImage = { ...annotatedImage }
    delete expectedImage.localFilePath

    expect(parseProjectBackup(JSON.stringify(backup))).toEqual({
      project,
      images: [expectedImage],
    })
  })

  it('preserves false-trigger categories on individual detections', () => {
    const backup = {
      ...createProjectBackup(project, []),
      images: [{
        ...image,
        detections: [{
          ...image.detections[0],
          annotation: {
            verified: true,
            category: 'false-trigger',
            annotatedBy: 'Reviewer',
            annotatedAt: '2025-07-12T08:00:00Z',
          },
        }],
      }],
    }

    const restored = parseProjectBackup(JSON.stringify(backup))
    expect(restored.images[0]?.detections[0]?.annotation?.category).toBe('false-trigger')
  })
})
