import { describe, expect, it } from 'vitest'
import { importProject, listImages } from '../../src/db'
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
})
