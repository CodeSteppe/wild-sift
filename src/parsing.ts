import type { ImageRecord, Site } from './types'

const patterns = [
  /(?<camera>[A-Za-z0-9-]+)[_-](?<date>\d{8})[_-](?<time>\d{6})/i,
  /(?<date>\d{4})(?<month>\d{2})(?<day>\d{2})[_-](?<hour>\d{2})(?<minute>\d{2})(?<second>\d{2})/,
  /(?<date>\d{4})[-_](?<month>\d{2})[-_](?<day>\d{2})[ T_-](?<hour>\d{2})[-_:](?<minute>\d{2})[-_:](?<second>\d{2})/,
]

export function hasTimezoneSuffix(value: string): boolean {
  return /(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
}

export function isValidTimezoneOffset(value?: string): boolean {
  return Boolean(value && /^(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(value))
}

export function isValidIsoDateTime(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/i.exec(value.replace(' ', 'T'))
  if (!match) return false
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, timezone] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const second = Number(secondText)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return month >= 1 && month <= 12
    && day >= 1 && day <= daysInMonth[month - 1]
    && hour <= 23 && minute <= 59 && second <= 59
    && (!timezone || timezone.toUpperCase() === 'Z' || isValidTimezoneOffset(timezone))
}

export function parseFilename(fileName: string): { captureTime?: string; cameraId?: string } {
  for (const pattern of patterns) {
    const match = pattern.exec(fileName)
    if (!match?.groups) continue
    const groups = match.groups
    const date = groups.date ?? ''
    const year = date.length === 8 ? date.slice(0, 4) : date
    const month = groups.month ?? date.slice(4, 6)
    const day = groups.day ?? date.slice(6, 8)
    const time = groups.time ?? `${groups.hour ?? '00'}${groups.minute ?? '00'}${groups.second ?? '00'}`
    const hour = time.slice(0, 2)
    const minute = time.slice(2, 4)
    const second = time.slice(4, 6)
    const candidate = `${year}-${month}-${day}T${hour}:${minute}:${second}`
    const parts = [year, month, day, hour, minute, second].map(Number)
    const [numericYear, numericMonth, numericDay, numericHour, numericMinute, numericSecond] = parts
    const checked = new Date(numericYear, numericMonth - 1, numericDay, numericHour, numericMinute, numericSecond)
    if (
      Number.isNaN(Date.parse(candidate))
      || checked.getFullYear() !== numericYear
      || checked.getMonth() !== numericMonth - 1
      || checked.getDate() !== numericDay
      || checked.getHours() !== numericHour
      || checked.getMinutes() !== numericMinute
      || checked.getSeconds() !== numericSecond
    ) continue
    return {
      captureTime: candidate,
      cameraId: groups.camera,
    }
  }
  return {}
}

export function parseSitesCsv(text: string): Site[] {
  const rows = text.split(/\r?\n/).filter((line) => line.trim())
  if (rows.length < 2) return []
  const delimiter = rows[0].includes('\t') ? '\t' : ','
  const headers = rows[0].split(delimiter).map((value) => value.trim().toLowerCase())
  const find = (keys: string[]) => headers.findIndex((header) => keys.includes(header))
  const idIndex = find(['siteid', 'site_id', '位点id', '位点编号', 'id'])
  const nameIndex = find(['sitename', 'site_name', '位点名称', '名称'])
  const lonIndex = find(['lon', 'longitude', '经度'])
  const latIndex = find(['lat', 'latitude', '纬度'])
  const habitatIndex = find(['habitat', '生境', '生境类型'])
  const startIndex = find(['deploymentstart', 'deployment_start', '布设开始时间'])
  const endIndex = find(['deploymentend', 'deployment_end', '布设结束时间'])
  if ([idIndex, lonIndex, latIndex].some((index) => index < 0)) {
    throw new Error('位点清单须包含位点 ID、经度、纬度列。')
  }
  return rows.slice(1).flatMap((row, index) => {
    const cells = row.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ''))
    const lon = Number(cells[lonIndex])
    const lat = Number(cells[latIndex])
    const siteId = cells[idIndex]
    if (!siteId || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return []
    return [{
      siteId,
      siteName: cells[nameIndex] || siteId || `位点 ${index + 1}`,
      lon,
      lat,
      habitat: cells[habitatIndex] || undefined,
      deploymentStart: cells[startIndex] || undefined,
      deploymentEnd: cells[endIndex] || undefined,
    }]
  })
}

export function makeImageRecord(file: File, projectId: string, relativePath?: string): ImageRecord {
  const parsed = parseFilename(file.name)
  return {
    id: crypto.randomUUID(),
    projectId,
    fileName: file.name,
    filePath: relativePath || file.webkitRelativePath || file.name,
    captureTime: parsed.captureTime,
    cameraId: parsed.cameraId,
    detections: [],
    annotation: null,
    status: 'unprocessed',
    importedAt: new Date().toISOString(),
  }
}
