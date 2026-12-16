import type { DataLicense } from './dataLicense'

export type DetectionCategory = 'animal' | 'person' | 'vehicle'
export type AnnotationCategory = DetectionCategory | 'false-trigger'

export interface SpeciesPrediction {
  label: string
  confidence: number
  scientificName?: string | null
  taxonRank?: string | null
  source: string
}

export interface DetectionAnnotation {
  verified: boolean
  category: AnnotationCategory
  taxonName?: string
  englishName?: string
  scientificName?: string
  count?: number
  individualId?: string
  notes?: string
  annotatedBy: string
  annotatedAt: string
}

export interface ManualObservation extends DetectionAnnotation {
  id: string
}

export interface CustomTaxon {
  id: string
  ranks: [string, string, string, string]
  taxonName: string
  scientificName: string
}

export interface Detection {
  id?: string
  bbox: [number, number, number, number]
  category: DetectionCategory
  annotation?: DetectionAnnotation
  speciesNetConfidence?: number | null
  detectorConfidence?: number | null
  confidence?: number
  speciesPrediction?: SpeciesPrediction | null
  speciesCandidates?: SpeciesPrediction[]
}

export interface Annotation {
  verified: boolean
  isFalseTrigger: boolean
  category: AnnotationCategory
  taxonName?: string
  englishName?: string
  scientificName?: string
  count?: number
  individualId?: string
  notes?: string
  annotatedBy: string
  annotatedAt: string
}

export interface Site {
  siteId: string
  siteName: string
  lon: number
  lat: number
  habitat?: string
  deploymentStart?: string
  deploymentEnd?: string
}

export interface Project {
  id: string
  name: string
  lead: string
  year: number
  region: string
  notes: string
  createdAt: string
  sites: Site[]
  timezoneOffset?: string
  samplingDesign?: 'simpleRandom' | 'systematicRandom' | 'clusteredRandom' | 'experimental' | 'targeted' | 'opportunistic'
  dataLicense?: DataLicense
  mediaLicense?: DataLicense
  customTaxa?: CustomTaxon[]
  customTaxonomyPaths?: [string, string, string, string][]
}

export interface ImageRecord {
  id: string
  projectId: string
  fileName: string
  filePath: string
  sha256?: string
  localFilePath?: string
  captureTime?: string
  cameraId?: string
  siteId?: string
  detections: Detection[]
  annotation: Annotation | null
  manualObservations?: ManualObservation[]
  status: 'unprocessed' | 'detected' | 'reviewed'
  importedAt: string
}
