import type { Project } from './types'

export type WorkspaceView = 'overview' | 'review' | 'map' | 'quality' | 'export'

export type ProjectStats = Record<string, { images: number; reviewed: number }>

export interface ProjectFormState {
  name: string
  lead: string
  year: number
  region: string
  notes: string
  sites: Project['sites']
  timezoneOffset: string
  samplingDesign: NonNullable<Project['samplingDesign']>
  dataLicense: Project['dataLicense'] | ''
  mediaLicense: Project['mediaLicense'] | ''
}
