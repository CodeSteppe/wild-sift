import { hasTimezoneSuffix, isValidIsoDateTime, isValidTimezoneOffset } from './parsing'
import { isImageReviewed } from './observationState'
import { DATA_LICENSE_OPTIONS } from './dataLicense'
import type { ImageRecord, Project } from './types'

export interface QualityIssue {
  title: string
  detail: string
  recordId?: string
  siteId?: string
  type: string
}

export function findQualityIssues(
  records: ImageRecord[],
  project: Project | null,
  checkedAt = new Date(),
): QualityIssue[] {
  const issues: QualityIssue[] = []
  if (project && records.some(isImageReviewed)) {
    const dataLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.dataLicense)
    const mediaLicense = DATA_LICENSE_OPTIONS.find((option) => option.value === project.mediaLicense)
    if (!project.dataLicense) {
      issues.push({
        title: '项目未设置数据许可证',
        detail: '公开提交前请确认授权，并在项目导出设置中选择数据许可证；不公开的数据可明确选择“不公开”。',
        type: 'license',
      })
    }
    if ((dataLicense?.uri || mediaLicense?.uri) && (!dataLicense?.uri || !mediaLicense?.uri)) {
      issues.push({
        title: 'Camtrap DP 许可范围不完整',
        detail: 'Camtrap DP 需要分别声明数据和影像许可；仅在两项均为公开许可证时才会写入许可信息。',
        type: 'license',
      })
    }
  }
  for (const site of project?.sites ?? []) {
    if (!Number.isFinite(site.lon) || !Number.isFinite(site.lat) || Math.abs(site.lon) > 180 || Math.abs(site.lat) > 90) {
      issues.push({
        title: `位点 ${site.siteName} 坐标无效`,
        detail: '请检查经纬度是否为 WGS84。',
        siteId: site.siteId,
        type: 'site',
      })
    }
    if (!site.deploymentStart || !site.deploymentEnd) {
      issues.push({
        title: `位点 ${site.siteName} 缺少布设起止时间`,
        detail: 'Camtrap DP 布设表要求填写布设开始和结束时间。',
        siteId: site.siteId,
        type: 'deployment',
      })
    } else if (!isValidIsoDateTime(site.deploymentStart) || !isValidIsoDateTime(site.deploymentEnd)) {
      issues.push({
        title: `位点 ${site.siteName} 的布设时间格式无效`,
        detail: '请提供有效的 ISO 8601 日期时间。',
        siteId: site.siteId,
        type: 'deployment',
      })
    }
  }
  const projectTimezone = project?.timezoneOffset
  const timestamps = [
    ...records.map((record) => record.captureTime),
    ...(project?.sites ?? []).flatMap((site) => [site.deploymentStart, site.deploymentEnd]),
  ].filter((value): value is string => Boolean(value))
  const needsTimezone = timestamps.some((value) => !hasTimezoneSuffix(value))
  if (needsTimezone && !isValidTimezoneOffset(projectTimezone)) {
    issues.push({
      title: projectTimezone ? '项目时区格式无效' : '项目未设置相机时区',
      detail: '无时区的时间需要明确设置有效的 UTC 偏移；请勿猜测时区。',
      type: 'timezone',
    })
  }
  for (const record of records) {
    if (!record.cameraId) {
      issues.push({
        title: `${record.fileName} 缺少相机编号`,
        detail: '可在影像审核区补充相机编号。',
        recordId: record.id,
        type: 'camera',
      })
    }
    if (!record.captureTime) issues.push({ title: `${record.fileName} 缺少拍摄时间`, detail: '文件名规则未识别时间，可在审核区手动补充。', recordId: record.id, type: 'metadata' })
    else if (!isValidIsoDateTime(record.captureTime)) issues.push({ title: `${record.fileName} 拍摄时间格式无效`, detail: '请检查时间是否为有效的 ISO 8601 日期时间。', recordId: record.id, type: 'metadata' })
    else if (Date.parse(record.captureTime) > checkedAt.getTime() + 86400000) issues.push({ title: `${record.fileName} 拍摄时间在未来`, detail: record.captureTime, recordId: record.id, type: 'time' })
    if (isImageReviewed(record)) {
      if (!record.siteId) {
        issues.push({ title: `${record.fileName} 尚未绑定位点`, detail: 'Camtrap DP 媒体表要求每张已审核影像关联到布设位点。', recordId: record.id, type: 'site' })
      } else if (project && !project.sites.some((site) => site.siteId === record.siteId)) {
        issues.push({ title: `${record.fileName} 关联了不存在的位点`, detail: `位点 ${record.siteId} 不在当前项目布设表中。`, recordId: record.id, type: 'site' })
      }
      const mediaPath = record.filePath.replaceAll('\\', '/').replace(/^\/+/, '')
      if (!mediaPath || /^[.~]/.test(mediaPath) || mediaPath.includes('..')) {
        issues.push({ title: `${record.fileName} 的媒体路径不符合 Camtrap DP 格式`, detail: '媒体路径必须是非空的有效 URL 或相对路径。', recordId: record.id, type: 'metadata' })
      }
    }
    const reviewedAnnotations = [
      ...(record.annotation?.verified && !record.annotation.isFalseTrigger
        ? [{ annotation: record.annotation, detectionIndex: undefined }]
        : []),
      ...(record.annotation?.verified && record.annotation.isFalseTrigger
        ? []
        : record.detections.flatMap((detection, detectionIndex) =>
            detection.annotation?.verified
              ? [{ annotation: detection.annotation, detectionIndex }]
              : [],
          )),
      ...(record.annotation?.verified && record.annotation.isFalseTrigger
        ? []
        : (record.manualObservations ?? []).map((annotation) => ({ annotation, detectionIndex: undefined }))),
    ]
    for (const { annotation, detectionIndex } of reviewedAnnotations) {
      if (annotation.category !== 'animal' || annotation.scientificName) continue
      const target = detectionIndex === undefined ? '' : ` 检测框 ${detectionIndex + 1}`
      issues.push({
        title: `${record.fileName}${target} 缺少学名`,
        detail: '补充学名有助于分类学匹配和 DwC-A 导出。',
        recordId: record.id,
        type: 'taxon',
      })
    }
  }
  const sorted = [...records].filter((record) => record.cameraId && record.captureTime).sort((a, b) => a.captureTime!.localeCompare(b.captureTime!))
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]
    const current = sorted[index]
    if (previous.cameraId === current.cameraId && Math.abs(Date.parse(current.captureTime!) - Date.parse(previous.captureTime!)) < 1000) {
      issues.push({ title: `疑似重复记录：${current.fileName}`, detail: `相机 ${current.cameraId} 在 1 秒内有多张影像。`, recordId: current.id, type: 'duplicate' })
    }
  }
  const byCamera = new Map<string, ImageRecord[]>()
  for (const record of records) {
    if (!record.cameraId) continue
    byCamera.set(record.cameraId, [...(byCamera.get(record.cameraId) ?? []), record])
  }
  for (const [cameraId, cameraRecords] of byCamera) {
    let run: ImageRecord[] = []
    for (const record of [...cameraRecords].sort((a, b) => (a.captureTime || '').localeCompare(b.captureTime || ''))) {
      if (record.annotation?.isFalseTrigger) run.push(record)
      else {
        if (run.length >= 20) issues.push({ title: `${cameraId} 有 ${run.length} 张连续假触发`, detail: '连续空拍只作提示，不会阻止导出。', recordId: run[0].id, type: 'empty-run' })
        run = []
      }
    }
    if (run.length >= 20) issues.push({ title: `${cameraId} 有 ${run.length} 张连续假触发`, detail: '连续空拍只作提示，不会阻止导出。', recordId: run[0].id, type: 'empty-run' })
  }
  return issues
}
