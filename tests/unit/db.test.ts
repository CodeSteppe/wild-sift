import { describe, expect, it } from 'vitest'
import {
  countProjectImages,
  deleteProjects,
  importProject,
  listImages,
  listProjects,
  updateImageRecord,
} from '../../src/db'
import type { ImageRecord, Project } from '../../src/types'

function makeProject(id: string): Project {
  return {
    id,
    name: id,
    lead: '',
    year: 2025,
    region: '',
    notes: '',
    createdAt: '2025-01-01T00:00:00Z',
    sites: [],
  }
}

function makeImage(id: string, projectId: string): ImageRecord {
  return {
    id,
    projectId,
    fileName: `${id}.JPG`,
    filePath: `${id}.JPG`,
    captureTime: '2025-07-12T08:00:00Z',
    detections: [],
    annotation: null,
    status: 'unprocessed',
    importedAt: '2025-07-12T08:00:00Z',
  }
}

describe('importProject', () => {
  it('replaces a project’s images without touching other projects', async () => {
    const project = makeProject('project-1')
    const otherProject = makeProject('project-2')
    await importProject(project, [makeImage('stale', project.id), makeImage('kept', project.id)])
    await importProject(otherProject, [makeImage('other', otherProject.id)])

    await importProject(project, [makeImage('kept', project.id)])

    expect((await listImages(project.id)).map((image) => image.id)).toEqual(['kept'])
    expect((await listImages(otherProject.id)).map((image) => image.id)).toEqual(['other'])
    await importProject(project, [])
    expect(await listImages(project.id)).toEqual([])
  })

  it('rejects image records belonging to another project', async () => {
    await expect(importProject(makeProject('project-1'), [makeImage('foreign', 'project-2')]))
      .rejects.toThrow('All images must belong to the imported project.')
  })

  it('deletes selected projects and their images without affecting other projects', async () => {
    const first = makeProject('batch-first')
    const second = makeProject('batch-second')
    const keep = makeProject('batch-keep')
    await importProject(first, [makeImage('batch-image-first', first.id)])
    await importProject(second, [makeImage('batch-image-second', second.id)])
    await importProject(keep, [makeImage('batch-image-keep', keep.id)])

    await deleteProjects([first.id, second.id, first.id])

    const remainingProjectIds = (await listProjects()).map((project) => project.id)
    expect(remainingProjectIds).not.toContain(first.id)
    expect(remainingProjectIds).not.toContain(second.id)
    expect(remainingProjectIds).toContain(keep.id)
    expect(await listImages(first.id)).toEqual([])
    expect(await listImages(second.id)).toEqual([])
    expect((await listImages(keep.id)).map((image) => image.id)).toEqual(['batch-image-keep'])
  })

  it('counts project and reviewed images without loading image records', async () => {
    const project = makeProject('count-project')
    await importProject(project, [
      makeImage('count-pending', project.id),
      {
        ...makeImage('count-reviewed', project.id),
        annotation: {
          verified: true,
          isFalseTrigger: false,
          category: 'animal',
          annotatedBy: 'Reviewer',
          annotatedAt: '2025-07-12T08:00:00Z',
        },
        status: 'reviewed',
      },
    ])

    await expect(countProjectImages(project.id)).resolves.toEqual({ images: 2, reviewed: 1 })
  })

  it('merges concurrent detection and annotation updates against the latest record', async () => {
    const project = makeProject('race-project')
    await importProject(project, [makeImage('race-image', project.id)])
    const detection: ImageRecord['detections'][number] = {
      bbox: [0.1, 0.2, 0.8, 0.9],
      category: 'animal',
      speciesNetConfidence: 0.9,
    }
    const annotation: NonNullable<ImageRecord['annotation']> = {
      verified: true,
      isFalseTrigger: false,
      category: 'animal',
      taxonName: '雪豹',
      annotatedBy: 'Reviewer',
      annotatedAt: '2025-07-12T08:00:00Z',
    }

    await Promise.all([
      updateImageRecord('race-image', (record) => ({
        ...record,
        detections: [detection],
        status: 'detected',
      })),
      updateImageRecord('race-image', (record) => ({
        ...record,
        annotation,
        status: 'reviewed',
      })),
    ])

    const saved = (await listImages(project.id))[0]
    expect(saved?.detections).toEqual([detection])
    expect(saved?.annotation).toEqual(annotation)
    expect(saved?.status).toBe('reviewed')
  })
})
