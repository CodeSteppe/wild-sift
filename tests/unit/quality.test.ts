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

  it('reports the site id for project-level coordinate and deployment issues', () => {
    const projectWithInvalidSite: Project = {
      ...project,
      sites: [{
        siteId: 'S1',
        siteName: 'Site 1',
        lon: 181,
        lat: 30,
        habitat: '',
        deploymentStart: '',
        deploymentEnd: '',
      }],
    }

    const issues = findQualityIssues([], projectWithInvalidSite)

    expect(issues).toContainEqual(expect.objectContaining({ type: 'site', siteId: 'S1' }))
    expect(issues).toContainEqual(expect.objectContaining({ type: 'deployment', siteId: 'S1' }))
  })

  it('reports missing camera ids as actionable record-level metadata issues', () => {
    expect(findQualityIssues([{ ...record, cameraId: '' }], project))
      .toContainEqual(expect.objectContaining({ type: 'camera', recordId: record.id }))
  })

  it('checks future timestamps against the requested quality-check time', () => {
    const capture = { ...record, captureTime: '2025-07-12T08:00:00Z' }

    expect(findQualityIssues([capture], project, new Date('2025-07-11T00:00:00Z')))
      .toContainEqual(expect.objectContaining({ type: 'time', recordId: record.id }))
    expect(findQualityIssues([capture], project, new Date('2025-07-14T00:00:00Z')))
      .not.toContainEqual(expect.objectContaining({ type: 'time', recordId: record.id }))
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

  it('requires a data license for reviewed records but accepts an explicit private choice', () => {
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
      .toContainEqual(expect.objectContaining({ type: 'license' }))
    expect(findQualityIssues([blankRecord], { ...project, dataLicense: 'not-public' }))
      .not.toContainEqual(expect.objectContaining({ type: 'license' }))
  })

  it('flags partially configured public licenses for Camtrap DP', () => {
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

    expect(findQualityIssues([blankRecord], { ...project, dataLicense: 'CC-BY-4.0' }))
      .toContainEqual(expect.objectContaining({ title: 'Camtrap DP 许可范围不完整', type: 'license' }))
  })

  it('accepts valid coordinates and timezone-qualified capture/deployment times', () => {
    const completeProject: Project = {
      ...project,
      timezoneOffset: 'Z',
      dataLicense: 'CC-BY-4.0',
      mediaLicense: 'CC0-1.0',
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
