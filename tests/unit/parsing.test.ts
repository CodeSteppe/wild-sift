import { describe, expect, it } from 'vitest'
import { parseFilename, parseSitesCsv } from '../../src/parsing'

describe('parseFilename', () => {
  it('parses camera IDs and compact date/time filenames', () => {
    expect(parseFilename('CAM01_20250715034800.JPG')).toEqual({
      captureTime: '2025-07-15T03:48:00',
      cameraId: 'CAM01',
    })
  })

  it('rejects impossible calendar dates', () => {
    expect(parseFilename('CAM01_20250230080000.JPG')).toEqual({})
  })
})

describe('parseSitesCsv', () => {
  it('preserves commas and escaped quotes inside quoted fields', () => {
    const sites = parseSitesCsv([
      '\uFEFFsiteId,siteName,lon,lat,habitat',
      'S1,"Creek, ""West""",104.1,30.7,"Pine, mixed forest"',
    ].join('\r\n'))

    expect(sites).toEqual([{
      siteId: 'S1',
      siteName: 'Creek, "West"',
      lon: 104.1,
      lat: 30.7,
      habitat: 'Pine, mixed forest',
      deploymentStart: undefined,
      deploymentEnd: undefined,
    }])
  })

  it('rejects an unterminated quoted field', () => {
    expect(() => parseSitesCsv('siteId,lon,lat\n"S1,104.1,30.7')).toThrow('未闭合的引号')
  })

  it('rejects blank coordinates instead of treating them as zero', () => {
    expect(() => parseSitesCsv('siteId,lon,lat\nS1,,30.7'))
      .toThrow('第 2 条记录：经度不能为空')
  })

  it('rejects duplicate site IDs with a row number', () => {
    expect(() => parseSitesCsv([
      'siteId,lon,lat',
      'S1,104.1,30.7',
      'S1,104.2,30.8',
    ].join('\n'))).toThrow('第 3 条记录：位点 ID「S1」重复')
  })

  it('rejects invalid rows without partially importing valid sites', () => {
    expect(() => parseSitesCsv([
      'siteId,lon,lat',
      'S1,104.1,30.7',
      'S2,181,30.8',
    ].join('\n'))).toThrow('未导入任何位点')
  })
})
