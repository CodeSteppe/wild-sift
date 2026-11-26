import type { Annotation, Detection, DetectionAnnotation, ImageRecord } from './types'

export type ObservationAnnotation = Annotation | DetectionAnnotation

export interface ImageObservation {
  annotation: ObservationAnnotation
  detection?: Detection
  detectionIndex?: number
}

export function isImageReviewed(image: ImageRecord): boolean {
  if (image.annotation?.verified) return true
  return image.detections.length > 0
    && image.detections.every((detection) => detection.annotation?.verified)
}

export function isDetectionReviewed(image: ImageRecord, detection: Detection): boolean {
  return Boolean(
    detection.annotation?.verified
    || (image.annotation?.verified && !image.annotation.isFalseTrigger),
  )
}

export function getImageObservations(image: ImageRecord): ImageObservation[] {
  if (!isImageReviewed(image)) return []
  if (image.annotation?.verified && image.annotation.isFalseTrigger) {
    return [{ annotation: image.annotation }]
  }
  const hasDetectionAnnotations = image.detections.some((detection) => detection.annotation?.verified)
  if (!hasDetectionAnnotations && image.annotation?.verified) {
    return [{ annotation: image.annotation }]
  }
  if (!image.detections.length) {
    return image.annotation?.verified ? [{ annotation: image.annotation }] : []
  }
  return image.detections.flatMap((detection, detectionIndex) => {
    const annotation = isDetectionReviewed(image, detection)
      ? detection.annotation?.verified ? detection.annotation : image.annotation
      : undefined
    return annotation ? [{ annotation, detection, detectionIndex }] : []
  })
}
