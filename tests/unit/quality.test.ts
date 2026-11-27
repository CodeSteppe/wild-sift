import { describe, expect, it } from 'vitest'
import { findQualityIssues } from '../../src/quality'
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
}

const record: ImageRecord = {
  id: 'image-1',
  projectId: project.id,
  fileName: 'CAM01.JPG',
  filePath: 'CAM01.JPG',
  captureTime: '2025-07-12T08:00:00Z',
  cameraId: 'CAM01',
  detections: [],
  annotation: null,
  status: 'unprocessed',
  importedAt: '2025-07-12T08:00:00Z',
}

describe('findQualityIssues', () => {
  it('requires a project timezone for local timestamps without an offset', () => {
    const issues = findQualityIssues(
      [{ ...record, captureTime: '2025-07-12T08:00:00' }],
      project,
    )

    expect(issues).toContainEqual(expect.objectContaining({ type: 'timezone' }))
    expect(issues).not.toContainEqual(expect.objectContaining({ type: 'metadata' }))
  })

  it('flags missing deployment links for reviewed blank images', () => {
    const blankRecord: ImageRecord = {
      ...record,
      annotation: {
        verified: true,
        isFalseTrigger: true,
        category: 'false-trigger',
        annotatedBy: 'Reviewer',
        annotatedAt: '2025-07-12T08:00:00Z',
      },
      status: 'reviewed',
    }

    expect(findQualityIssues([blankRecord], project))
      .toContainEqual(expect.objectContaining({ type: 'site', recordId: blankRecord.id }))
  })

  it('flags reviewed records whose site is not present in the deployment table', () => {
    const linkedRecord: ImageRecord = {
      ...record,
      siteId: 'missing-site',
      annotation: {
        verified: true,
        isFalseTrigger: true,
        category: 'false-trigger',
        annotatedBy: 'Reviewer',
        annotatedAt: '2025-07-12T08:00:00Z',
      },
      status: 'reviewed',
    }

    expect(findQualityIssues([linkedRecord], project))
      .toContainEqual(expect.objectContaining({ type: 'site', recordId: linkedRecord.id }))
  })

  it('accepts valid coordinates and timezone-qualified capture/deployment times', () => {
    const completeProject: Project = {
      ...project,
      timezoneOffset: 'Z',
      sites: [{
        siteId: 'S1',
        siteName: 'Site 1',
        lon: 104.1,
        lat: 30.7,
        deploymentStart: '2025-07-01T00:00:00Z',
        deploymentEnd: '2025-07-31T23:59:59Z',
      }],
    }

    expect(findQualityIssues([{ ...record, siteId: 'S1' }], completeProject)).toEqual([])
  })
})
